// Contact identity safety rails.
//
// Audit #6 found that merging one Contact into another repoints exactly
// three tables — tasks, contact_notes, deals — and then DELETEs the loser.
// Every other table that points at a Contact is left to the foreign key,
// and most of those cascade. So a merge silently destroys sales calls,
// client sessions, Stripe identities and waitlist entries, and aborts
// outright when the loser has an Application or a waitlist invitation.
//
// The same cascade sits behind ordinary Contact deletion, which the UI
// offered in three places with nothing but a generic confirm dialog.
//
// Neither operation has ever been used on real data: every historical
// merge was a deliberate SQL migration, which is why live referential
// integrity is clean. Rather than rely on that continuing, both paths are
// closed here until a genuinely transactional merge exists.
//
// This module is the single place that decides. The UI reads it, both
// data providers read it, and the Edge Function mirrors its message.

/**
 * Whether merging one Contact into another is available.
 *
 * Stays false until a merge exists that repoints every dependent table
 * inside one transaction and records what it moved.
 */
export const CONTACT_MERGE_ENABLED = false;

/**
 * Whether deleting a Contact outright is available.
 *
 * Deleting a Contact cascades into deals, sales_calls, client_sessions,
 * contact_notes, contact_stripe_customers, tasks and waitlist_entries —
 * years of business history behind one confirm dialog.
 */
export const CONTACT_DELETE_ENABLED = false;

export const CONTACT_MERGE_DISABLED_MESSAGE =
  "Contact merge is temporarily unavailable while identity safety work is being completed.";

export const CONTACT_DELETE_DISABLED_MESSAGE =
  "Deleting a contact is temporarily unavailable while identity safety work is being completed.";

/** Machine-readable codes, so a caller can tell refusal from failure. */
export const CONTACT_MERGE_DISABLED_CODE = "contact_merge_disabled";
export const CONTACT_DELETE_DISABLED_CODE = "contact_delete_disabled";

/**
 * Refuse a merge before anything is read or written.
 *
 * Both data providers call this first. It throws rather than resolving,
 * so no caller can mistake a refusal for a completed merge.
 */
export const refuseContactMerge = (): never => {
  const error = new Error(CONTACT_MERGE_DISABLED_MESSAGE) as Error & {
    code?: string;
  };
  error.code = CONTACT_MERGE_DISABLED_CODE;
  throw error;
};

/**
 * Refuse a Contact deletion before anything is written.
 *
 * Both data providers call this for the `contacts` resource, so removing
 * the buttons is not the whole of it: any code path that reaches for
 * delete gets the same answer.
 */
export const refuseContactDelete = (): never => {
  const error = new Error(CONTACT_DELETE_DISABLED_MESSAGE) as Error & {
    code?: string;
  };
  error.code = CONTACT_DELETE_DISABLED_CODE;
  throw error;
};

/**
 * The classification for two Contacts that look like the same person but
 * cannot be proved to be.
 *
 * Merging is only ever justified by an exact provider identity or an exact
 * normalized address. A shared name is not evidence — two people really do
 * share a name, and Terra Israd 212/213 is exactly that case, confirmed
 * independently.
 */
export const POSSIBLE_DUPLICATE_OWNER_REVIEW =
  "possible_duplicate_owner_review";

/**
 * The pairs carrying that classification today, recorded here rather than
 * written onto the Contacts themselves — the review is about them, not a
 * fact about them, and nothing should mutate a real person's record to
 * hold a question.
 *
 * Every one of these is the same shape: one side with a real address and
 * full history, one side holding a single Application and no address at
 * all. They share no normalized email and no Stripe customer, and the
 * orphan side's Application contains no address anywhere in its answers,
 * so no deterministic evidence exists to settle them. The owner reviewed
 * them on 2026-09-19 and chose to leave all four unmerged.
 *
 * This is a record, not a mechanism: nothing reads it to act. If a
 * deterministic identity later arrives for one of these people — a Gmail
 * address, an Instagram account — `record_external_identity()` resolves it
 * on evidence and the pair leaves this list.
 */
export const CONTACTS_AWAITING_DUPLICATE_REVIEW: ReadonlyArray<
  readonly [number, number]
> = [
  [106, 344],
  [133, 364],
  [142, 341],
  [161, 349],
];

/**
 * What actually happens to each table when a Contact row is deleted.
 *
 * Read from the live database during the Slice 0 audit and frozen here.
 * `contactSafety.test.ts` asserts the repo's SQL still declares exactly
 * this, so a future schema change cannot quietly widen the blast radius
 * or add a new dependent table nobody accounted for.
 */
export type ContactDeleteRule = "CASCADE" | "NO ACTION" | "SET NULL";

export const CONTACT_FK_DELETE_RULES: Record<string, ContactDeleteRule> = {
  // Destroyed with the Contact.
  client_sessions: "CASCADE",
  contact_notes: "CASCADE",
  contact_stripe_customers: "CASCADE",
  deals: "CASCADE",
  sales_calls: "CASCADE",
  tasks: "CASCADE",
  waitlist_entries: "CASCADE",
  // A person's provider identities are about them and go with them.
  contact_external_identities: "CASCADE",
  // Kit work owed on this person's behalf (20260928200000). It is about
  // them, it is meaningless without them, and it never held anything the
  // CRM could not say for itself — the tag is already recorded on the
  // operation, and the operation exists only to get that tag to Kit. The
  // application it belongs to blocks the delete anyway.
  kit_sync_operations: "CASCADE",
  // Block the delete instead, which is why a merge aborts for anyone who
  // ever applied.
  applications: "NO ACTION",
  waitlist_invitations: "NO ACTION",
  // The record that a merge happened outlives both sides of it: deleting
  // a Contact that was ever merged would erase the explanation for where
  // its history went.
  contact_merges: "NO ACTION",
  // contacts points at itself: merged_into_contact_id. Clearing it loses
  // only the forwarding pointer, never a record.
  contacts: "SET NULL",
  // A public Practice signup Leif has not answered yet (20261222130000).
  // SET NULL rather than CASCADE: the review's reason for existing is the
  // ADDRESS, which it stores itself — the Contact link is a convenience
  // for the one case that has a single Contact, and an ambiguous review
  // has none at all. Deleting a Contact should not erase the question of
  // what to do about an address that arrived twice.
  practice_waitlist_signup_reviews: "SET NULL",
};

/** The tables a Contact delete would destroy, worst first. */
export const CONTACT_CASCADE_TABLES = Object.entries(CONTACT_FK_DELETE_RULES)
  .filter(([, rule]) => rule === "CASCADE")
  .map(([table]) => table)
  .sort();
