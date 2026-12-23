import { execFileSync } from "node:child_process";
import { describe, expect, test } from "vitest";

import {
  buildPracticeImportPreview,
  normalizeEmail,
  type ExistingContactMatch,
} from "../../src/components/atomic-crm/waitlist/practiceWaitlistImport";

// The import preview and the signup authority must reach the same verdict.
//
// They do not share code, and they do not read the same thing. The preview
// runs in the browser and derives addresses from `contacts.email_jsonb`;
// `join_practice_waitlist()` runs in Postgres and reads the
// `contact_email_addresses` view. Two readings of "who owns this address"
// is exactly the shape that drifts — and the consequence here is a preview
// that promises "9 new" and an apply that silently does something else.
//
// So this runs BOTH against a real database and compares them, address by
// address. It needs a local Postgres with the chain replayed, which CI
// does not have, so it is opt-in:
//
//   PRACTICE_DB_PARITY=1 npx vitest run --project contracts contracts/practice
//
// Without the flag it skips rather than passes, so a green CI never claims
// this ran.

const ENABLED = process.env.PRACTICE_DB_PARITY === "1";
const CWD = "/Users/NatashaMKraus/Projects/leif-crm-practice-waitlist";

const sql = <T>(statement: string): T => {
  const out = execFileSync(
    "npx",
    ["supabase", "db", "query", "--local", statement],
    { encoding: "utf8", stdio: "pipe", cwd: CWD },
  );
  return JSON.parse(out.slice(out.indexOf("{"))).rows[0].j as T;
};

type ContactRow = { id: number; email_jsonb: { email?: string }[] | null };
type EntryRow = {
  contact_id: number;
  status: string;
  cohort_id: number | null;
};

// Exactly what ImportPracticeWaitlistDialog builds, from the same two
// resources, so this tests the real lookup rather than a convenient one.
const buildLookup = (contacts: ContactRow[], entries: EntryRow[]) => {
  const byEmail = new Map<string, Set<string>>();
  for (const contact of contacts) {
    for (const entry of contact.email_jsonb ?? []) {
      const key = normalizeEmail(entry?.email ?? "");
      if (!key) continue;
      const bucket = byEmail.get(key) ?? new Set<string>();
      bucket.add(String(contact.id));
      byEmail.set(key, bucket);
    }
  }
  const rank = (status: string) =>
    status === "waiting" || status === "invited"
      ? 0
      : status === "converted"
        ? 1
        : 2;
  const statusByContact = new Map<string, string>();
  for (const entry of entries) {
    const key = String(entry.contact_id);
    const existing = statusByContact.get(key);
    if (!existing || rank(entry.status) < rank(existing)) {
      statusByContact.set(key, entry.status);
    }
  }
  return (email: string): ExistingContactMatch | undefined => {
    const owners = byEmail.get(email);
    if (!owners || owners.size === 0) return undefined;
    const only = owners.size === 1 ? [...owners][0] : null;
    return {
      contactCount: owners.size,
      contactId: only,
      waitlistStatus: only
        ? ((statusByContact.get(only) ??
            null) as ExistingContactMatch["waitlistStatus"])
        : null,
    };
  };
};

// What the preview promises, and what the authority must then answer.
const AGREES: Record<string, string[]> = {
  new: ["joined"],
  "existing-contact": ["joined"],
  "already-waiting": ["already-waiting", "already-converted"],
  "needs-review": ["ambiguous", "previously-removed"],
  skipped: [],
};

describe.skipIf(!ENABLED)(
  "the import preview and the signup authority agree",
  () => {
    test("on every shape, read from one real database", () => {
      const offerId = sql<number>(
        "select id as j from offers where type='membership' and name='The Practice'",
      );
      const contacts = sql<ContactRow[]>(
        "select coalesce(json_agg(json_build_object('id',id,'email_jsonb',email_jsonb)), '[]'::json) as j from contacts",
      );
      const entries = sql<EntryRow[]>(
        `select coalesce(json_agg(json_build_object('contact_id',contact_id,'status',status,'cohort_id',cohort_id)), '[]'::json) as j
           from waitlist_entries where offer_id = ${offerId}`,
      );

      const lookup = buildLookup(contacts, entries);

      // Every address the clean-room scenarios created, plus one nobody
      // has ever seen. Secondary addresses and mixed case included on
      // purpose: those are where the two readings would diverge.
      const addresses = [
        "brand-new@example.invalid",
        "Secondary@Example.INVALID",
        "shared@example.invalid",
        "removed@example.invalid",
        "race@example.invalid",
        "nobody-at-all@example.invalid",
      ];
      const csv = ["Email Address", ...addresses].join("\n");

      const preview = buildPracticeImportPreview(csv, lookup);
      expect(preview.rows).toHaveLength(addresses.length);

      for (const row of preview.rows) {
        const answer = sql<{ status: string }>(
          `select public.join_practice_waitlist('${row.normalizedEmail}', 'manual') as j`,
        );
        expect(
          AGREES[row.disposition],
          `${row.normalizedEmail}: preview said ${row.disposition}, authority said ${answer.status}`,
        ).toContain(answer.status);
      }
      // Each address is a separate CLI round-trip against a real
      // database, so this is seconds rather than milliseconds.
    }, 120_000);

    test("a secondary address resolves to the same single Contact in both", () => {
      // The one case the view and email_jsonb could most easily disagree
      // on: an address that is not the person's first.
      const normalized = "secondary@example.invalid";
      const viaView = sql<number>(
        `select count(distinct contact_id) as j from contact_email_addresses where normalized_email='${normalized}'`,
      );
      const contacts = sql<ContactRow[]>(
        "select coalesce(json_agg(json_build_object('id',id,'email_jsonb',email_jsonb)), '[]'::json) as j from contacts",
      );
      const viaPreview = buildLookup(contacts, [])(normalized);

      expect(viaView).toBe(1);
      expect(viaPreview?.contactCount).toBe(1);
    });

    test("an ambiguous address is ambiguous to both", () => {
      const normalized = "shared@example.invalid";
      const viaView = sql<number>(
        `select count(distinct contact_id) as j from contact_email_addresses where normalized_email='${normalized}'`,
      );
      const contacts = sql<ContactRow[]>(
        "select coalesce(json_agg(json_build_object('id',id,'email_jsonb',email_jsonb)), '[]'::json) as j from contacts",
      );
      const viaPreview = buildLookup(contacts, [])(normalized);

      expect(viaView).toBeGreaterThan(1);
      expect(viaPreview?.contactCount).toBe(viaView);
      expect(viaPreview?.contactId).toBeNull();
    });
  },
);
