import type { DataProvider, Identifier } from "ra-core";

import type { Contact, Offer, WaitlistEntry } from "../types";
import { normalizeEmail } from "./practiceWaitlistImport";

// One address onto The Practice waitlist, from the owner's import.
//
// Production runs `import_practice_waitlist_email()`, which delegates to
// the same `join_practice_waitlist()` the public form uses — so an
// imported row and a submitted row are decided by one implementation,
// inside one transaction.
//
// The mirror below exists for FakeRest and unit tests, following the same
// shape as recordSalesCallNoShow.ts: the real provider exposes the
// transactional path, and anything without it falls through. It is a
// mirror, not a second authority — when the rule changes, it changes in
// the migration first and here second.

export type ImportPracticeResult = {
  status:
    | "joined"
    | "already-waiting"
    | "already-converted"
    | "previously-removed"
    | "ambiguous"
    | "do-not-engage"
    | "invalid-email"
    | "offer-missing";
};

type ImportCapableProvider = DataProvider & {
  importPracticeWaitlistEmail?: (email: string) => Promise<{ status: string }>;
};

export const importPracticeWaitlistEmail = async (
  dataProvider: DataProvider,
  email: string,
): Promise<ImportPracticeResult> => {
  const rpc = (dataProvider as ImportCapableProvider)
    .importPracticeWaitlistEmail;
  if (typeof rpc === "function") {
    const result = await rpc(email);
    return { status: result.status } as ImportPracticeResult;
  }

  const normalized = normalizeEmail(email);
  if (!normalized || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    return { status: "invalid-email" };
  }

  const { data: offers } = await dataProvider.getList<Offer>("offers", {
    filter: { type: "membership", name: "The Practice" },
    pagination: { page: 1, perPage: 1 },
    sort: { field: "id", order: "ASC" },
  });
  const offer = offers?.[0];
  if (!offer) return { status: "offer-missing" };

  const { data: contacts } = await dataProvider.getList<Contact>("contacts", {
    filter: {},
    pagination: { page: 1, perPage: 5000 },
    sort: { field: "id", order: "ASC" },
  });
  const owning = (contacts ?? []).filter((contact) =>
    (contact.email_jsonb ?? []).some(
      (entry: { email?: string }) =>
        entry?.email && normalizeEmail(entry.email) === normalized,
    ),
  );

  if (owning.length > 1) return { status: "ambiguous" };

  let contactId: Identifier;
  if (owning.length === 1) {
    const contact = owning[0];
    if (contact.sales_eligibility === "do_not_engage") {
      return { status: "do-not-engage" };
    }
    contactId = contact.id;
  } else {
    const now = new Date().toISOString();
    const { data: created } = await dataProvider.create<Contact>("contacts", {
      data: {
        // No invented name: an address is not a person's name.
        email_jsonb: [{ email: normalized, type: "Other" }],
        phone_jsonb: [],
        tags: [],
        has_newsletter: false,
        first_seen: now,
        last_seen: now,
        sales_eligibility: "normal",
      } as Partial<Contact>,
    });
    contactId = created.id;
  }

  const { data: entries } = await dataProvider.getList<WaitlistEntry>(
    "waitlist_entries",
    {
      filter: { contact_id: contactId, offer_id: offer.id },
      pagination: { page: 1, perPage: 20 },
      sort: { field: "id", order: "ASC" },
    },
  );
  const existing = (entries ?? []).filter((entry) => entry.cohort_id == null);
  if (existing.some((e) => e.status === "waiting" || e.status === "invited")) {
    return { status: "already-waiting" };
  }
  if (existing.some((e) => e.status === "converted")) {
    return { status: "already-converted" };
  }
  if (existing.some((e) => e.status === "removed")) {
    // A removal was a decision; the import does not overturn it.
    return { status: "previously-removed" };
  }

  await dataProvider.create<WaitlistEntry>("waitlist_entries", {
    data: {
      contact_id: contactId,
      offer_id: offer.id,
      cohort_id: null,
      status: "waiting",
      source: "manual",
      joined_at: new Date().toISOString(),
    } as Partial<WaitlistEntry>,
  });

  return { status: "joined" };
};
