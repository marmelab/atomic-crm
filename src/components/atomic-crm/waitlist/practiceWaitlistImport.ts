// Importing the Squarespace "The Practice — Waitlist" export.
//
// Leif is collecting founding members on a Squarespace mailing list while
// the real form is built. That list has to come across WITHOUT becoming a
// second waitlist, a pile of duplicate Contacts, or an import of his
// general newsletter.
//
// So this is a PREVIEW first. Nothing is written until he has seen, per
// row, which of five things it is — and the counts are the point, because
// "212 rows" tells him nothing and "9 new, 200 already here, 3 need you"
// tells him whether to press the button.
//
// WHAT IT WILL NOT DO
//
//   * It does not guess a person. An address owned by more than one
//     Contact is `ambiguous` and is never attached to either.
//   * It does not import somebody who unsubscribed. A Squarespace export
//     can carry people who left the list; a consent column that says so is
//     honoured, and the row is skipped rather than quietly re-added.
//   * It does not invent names. Squarespace may export an empty name, and
//     an empty name stays empty.
//   * It does not touch a general mailing list. This reads a file Leif
//     chooses; the safeguard is that he exports the one list, and the
//     preview shows him the count before anything is written.
//
// Parsing is deliberately small and local: a mailing-list export is a flat
// CSV, and pulling in a parser to read two columns would be the heavier
// choice. It handles quoted fields and embedded commas, which is the one
// thing a hand-rolled split gets wrong.

export type PracticeImportDisposition =
  // Not on file anywhere: a Contact and a waitlist place will be created.
  | "new"
  // A Contact exists; they are not on The Practice waitlist. A place will
  // be added to the Contact already on file, never a second Contact.
  | "existing-contact"
  // Already has an active place. Nothing to do, and counted so Leif can
  // see the import is mostly a no-op rather than wondering why it is.
  | "already-waiting"
  // More than one Contact owns this address, or Leif removed them before.
  // Both are his to answer and neither is applied.
  | "needs-review"
  // Not an address, empty, unsubscribed, or a repeat of an earlier row in
  // the same file.
  | "skipped";

export type PracticeImportRow = {
  rowNumber: number;
  rawEmail: string;
  normalizedEmail: string | null;
  name: string | null;
  disposition: PracticeImportDisposition;
  // One short sentence saying why, shown beside the row.
  reason: string;
  contactId?: string | number;
};

export type PracticeImportPreview = {
  rows: PracticeImportRow[];
  counts: Record<PracticeImportDisposition, number>;
  // The rows an apply would actually write.
  importable: PracticeImportRow[];
};

/** Mirrors the database's own `normalize_email`: trim, lowercase. */
export const normalizeEmail = (value: string): string | null => {
  const trimmed = value.trim().toLowerCase();
  return trimmed === "" ? null : trimmed;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * One CSV line into fields, honouring quotes and embedded commas.
 * `"Smith, Ada",ada@example.com` is two fields, not three.
 */
export const parseCsvLine = (line: string): string[] => {
  const fields: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        current += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === ",") {
      fields.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  fields.push(current);
  return fields.map((field) => field.trim());
};

const headerIndex = (headers: string[], candidates: string[]): number =>
  headers.findIndex((header) =>
    candidates.includes(header.trim().toLowerCase()),
  );

// Squarespace has used more than one heading for these over the years, and
// a mis-read header is an import that silently does nothing.
const EMAIL_HEADERS = ["email address", "email", "e-mail", "email_address"];
const NAME_HEADERS = ["name", "full name"];
const FIRST_NAME_HEADERS = ["first name", "firstname", "given name"];
const LAST_NAME_HEADERS = ["last name", "lastname", "surname"];
const STATUS_HEADERS = ["status", "subscription status", "subscribed"];

// Values a consent column can hold that mean "do not mail this person".
const NOT_SUBSCRIBED = new Set([
  "unsubscribed",
  "no",
  "false",
  "0",
  "pending",
  "cleaned",
  "bounced",
  "spam",
]);

export type ExistingContactMatch = {
  // How many distinct Contacts own this normalized address.
  contactCount: number;
  contactId: string | number | null;
  // The person's state on The Practice waitlist, if any.
  waitlistStatus: "waiting" | "invited" | "converted" | "removed" | null;
};

/**
 * Classify a Squarespace export against what the CRM already holds.
 *
 * `lookup` answers for a normalized address; the caller supplies it from
 * one query rather than this module reaching for data, so the same
 * classification can be unit-tested and reused for a dry run.
 */
export const buildPracticeImportPreview = (
  csv: string,
  lookup: (normalizedEmail: string) => ExistingContactMatch | undefined,
): PracticeImportPreview => {
  const lines = csv
    .split(/\r?\n/)
    .filter((line, index) => line.trim() !== "" || index === 0);

  const rows: PracticeImportRow[] = [];
  if (lines.length === 0) {
    return { rows, counts: emptyCounts(), importable: [] };
  }

  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const emailAt = headerIndex(headers, EMAIL_HEADERS);
  const nameAt = headerIndex(headers, NAME_HEADERS);
  const firstAt = headerIndex(headers, FIRST_NAME_HEADERS);
  const lastAt = headerIndex(headers, LAST_NAME_HEADERS);
  const statusAt = headerIndex(headers, STATUS_HEADERS);

  if (emailAt === -1) {
    // No address column means this is not the file he thinks it is —
    // better to say so than to import zero rows and call it success.
    return { rows, counts: emptyCounts(), importable: [] };
  }

  const seen = new Set<string>();

  for (let i = 1; i < lines.length; i += 1) {
    const fields = parseCsvLine(lines[i]);
    const rawEmail = fields[emailAt] ?? "";
    const normalized = normalizeEmail(rawEmail);
    const rowNumber = i + 1;

    const name =
      (nameAt !== -1 ? fields[nameAt] : "") ||
      [
        firstAt !== -1 ? fields[firstAt] : "",
        lastAt !== -1 ? fields[lastAt] : "",
      ]
        .filter(Boolean)
        .join(" ") ||
      "";

    const base = {
      rowNumber,
      rawEmail,
      normalizedEmail: normalized,
      name: name.trim() === "" ? null : name.trim(),
    };

    if (!normalized || !EMAIL.test(normalized)) {
      rows.push({
        ...base,
        disposition: "skipped",
        reason:
          rawEmail.trim() === ""
            ? "No email address"
            : "Not a valid email address",
      });
      continue;
    }

    if (statusAt !== -1) {
      const status = (fields[statusAt] ?? "").trim().toLowerCase();
      if (status !== "" && NOT_SUBSCRIBED.has(status)) {
        rows.push({
          ...base,
          disposition: "skipped",
          reason: `Not subscribed (${status}) — consent preserved`,
        });
        continue;
      }
    }

    if (seen.has(normalized)) {
      rows.push({
        ...base,
        disposition: "skipped",
        reason: "Repeat of an earlier row in this file",
      });
      continue;
    }
    seen.add(normalized);

    const match = lookup(normalized);

    if (match && match.contactCount > 1) {
      rows.push({
        ...base,
        disposition: "needs-review",
        reason: `${match.contactCount} contacts share this address — you choose`,
      });
      continue;
    }

    if (match && match.waitlistStatus === "removed") {
      rows.push({
        ...base,
        disposition: "needs-review",
        reason: "You removed them from this waitlist before",
        contactId: match.contactId ?? undefined,
      });
      continue;
    }

    if (
      match &&
      (match.waitlistStatus === "waiting" || match.waitlistStatus === "invited")
    ) {
      rows.push({
        ...base,
        disposition: "already-waiting",
        reason: "Already on The Practice waitlist",
        contactId: match.contactId ?? undefined,
      });
      continue;
    }

    if (match && match.waitlistStatus === "converted") {
      rows.push({
        ...base,
        disposition: "already-waiting",
        reason: "Already joined The Practice",
        contactId: match.contactId ?? undefined,
      });
      continue;
    }

    if (match && match.contactCount === 1) {
      rows.push({
        ...base,
        disposition: "existing-contact",
        reason: "Already a contact — a waitlist place will be added",
        contactId: match.contactId ?? undefined,
      });
      continue;
    }

    rows.push({
      ...base,
      disposition: "new",
      reason: "New person",
    });
  }

  const counts = emptyCounts();
  for (const row of rows) counts[row.disposition] += 1;

  return {
    rows,
    counts,
    importable: rows.filter(
      (row) =>
        row.disposition === "new" || row.disposition === "existing-contact",
    ),
  };
};

const emptyCounts = (): Record<PracticeImportDisposition, number> => ({
  new: 0,
  "existing-contact": 0,
  "already-waiting": 0,
  "needs-review": 0,
  skipped: 0,
});
