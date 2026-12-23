import type { KitTagEvent } from "./applications/kitTagActions";
import type { Identifier, RaRecord } from "ra-core";
import type { ComponentType } from "react";

import type {
  COMPANY_CREATED,
  CONTACT_CREATED,
  CONTACT_NOTE_CREATED,
  DEAL_CREATED,
  DEAL_NOTE_CREATED,
} from "./consts";

export type SignUpData = {
  email: string;
  password: string;
  first_name: string;
  last_name: string;
};

export type SalesFormData = {
  avatar?: string;
  email: string;
  password?: string;
  first_name: string;
  last_name: string;
  administrator: boolean;
  disabled: boolean;
};

export type Sale = {
  first_name: string;
  last_name: string;
  administrator: boolean;
  avatar?: RAFile;
  disabled?: boolean;
  user_id: string;

  /**
   * This is a copy of the user's email, to make it easier to handle by react admin
   * DO NOT UPDATE this field directly, it should be updated by the backend
   */
  email: string;

  /**
   * This is used by the fake rest provider to store the password
   * DO NOT USE this field in your code besides the fake rest provider
   * @deprecated
   */
  password?: string;
} & Pick<RaRecord, "id">;

export type Company = {
  name: string;
  logo: RAFile;
  sector: string;
  size: 1 | 10 | 50 | 250 | 500;
  linkedin_url: string;
  website: string;
  phone_number: string;
  address: string;
  zipcode: string;
  city: string;
  state_abbr: string;
  sales_id?: Identifier;
  created_at: string;
  description: string;
  revenue: string;
  tax_identifier: string;
  country: string;
  context_links?: string[];
  nb_contacts?: number;
  nb_deals?: number;
} & Pick<RaRecord, "id">;

export type EmailAndType = {
  email: string;
  type: "Work" | "Home" | "Other";
};

export type PhoneNumberAndType = {
  number: string;
  type: "Work" | "Home" | "Other";
};

// Independent of `status` (None/Cold/Warm/Hot — the relationship
// temperature). 'do_not_engage' is a durable future-sales gate set
// by Application review (Native Applications slice, §7) — the anchor a
// future Kit suppression sync would read from.
export type ContactSalesEligibility = "normal" | "do_not_engage";

export type Contact = {
  first_name: string;
  last_name: string;
  title: string;
  company_id?: Identifier | null;
  email_jsonb: EmailAndType[];
  avatar?: Partial<RAFile>;
  linkedin_url?: string | null;
  first_seen: string;
  last_seen: string;
  has_newsletter: boolean;
  tags: number[];
  gender: string;
  sales_id?: Identifier;
  status: string;
  // Free-text human memory cues ("nurse · Florida · 50s · anxious").
  // Never computed on, never required, never inferred — see
  // contacts/ContactIdentifiers.tsx.
  identifiers?: string | null;
  sales_eligibility: ContactSalesEligibility;
  // Stripe test-mode integration slice: one Stripe Customer per Contact,
  // reused across every Deal/Checkout for them. Never raw card/bank data.
  stripe_customer_id?: string | null;
  background: string;
  phone_jsonb: PhoneNumberAndType[];
  nb_tasks?: number;
  company_name?: string;
  // contacts_summary's computed relationship columns (Contacts UX cleanup
  // pass) — derived from real Deal/Application/Enrollment/Waitlist rows,
  // never persisted/mutated data. Optional: only present when read through
  // the "contacts" resource (which both providers route to
  // contacts_summary), not on a bare contacts-table row.
  offer_ids?: Identifier[];
  is_current_client?: boolean;
  is_past_client?: boolean;
  has_applied?: boolean;
  is_on_waitlist?: boolean;
  has_nurture_deal?: boolean;
} & Pick<RaRecord, "id">;

export type ContactNote = {
  contact_id: Identifier;
  text: string;
  date: string;
  sales_id: Identifier;
  status: string;
  attachments?: AttachmentNote[];
} & Pick<RaRecord, "id">;

export type OfferType = "individual" | "group" | "membership";

// A persistent product/program definition (e.g. The Living Example,
// Growing Yourself Up). Few rows, changes rarely.
export type Offer = {
  name: string;
  type: OfferType;
  duration: string;
  current_price: number;
  // Scholarship Pricing + Capacity slice: the locked, admin-editable
  // scholarship total for this Offer (mirrors current_price — live,
  // never itself historically authoritative for an already-sold
  // Opportunity). Null means this Offer has no scholarship pricing
  // configured.
  scholarship_price?: number | null;
  // Only meaningful for individual offers; group offers manage capacity
  // per-Cohort instead.
  max_active_clients?: number | null;
  // Whether offboarding a client of this programme asks them for a
  // testimonial. The Living Example does; Growing Yourself Up uses the
  // same offboarding engine but is deliberately not switched on.
  collects_testimonial?: boolean;
  // When this Offer began asking. Null means it never has, so none of its
  // Enrollments are eligible — which is also what stops a recreated Offer
  // row being enabled by inheriting a name.
  testimonial_activated_at?: string | null;
  is_active: boolean;
  // Acuity/Sales Call Lifecycle slice: only meaningful for an individual
  // Offer (e.g. The Living Example) — a group Offer maps per-Cohort
  // instead (see Cohort.acuity_appointment_type_id).
  acuity_appointment_type_id?: string | null;
  // Client + Session Operations slice: a SEPARATE mapping identifying this
  // Offer's PAID CLIENT SESSION appointment type (e.g. The Living
  // Example's real "Zoom 1:1", 90522599) — never the same value as
  // acuity_appointment_type_id above, and resolved by a completely
  // separate function (sessions/clientSessionAcuityMapping.ts) so a paid
  // session can never enter sales_call matching or vice versa.
  client_session_acuity_appointment_type_id?: string | null;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

// A queryable, structured payment plan for an Offer. "Financial Need"-style
// options are authorized case-by-case (is_public: false), not offered to
// every prospect by default.
// Scholarship Pricing + Capacity slice: which Deal pricing mode this option
// prices for — a standard-priced option must never become selectable for a
// scholarship Deal, and vice versa (enforced at both the query layer and
// the DB layer — see handle_deal_saved()'s cross-validation).
export type PricingMode = "standard" | "scholarship";

export type OfferPaymentOption = {
  offer_id: Identifier;
  name: string;
  total: number;
  installments: number;
  installment_amount: number;
  // Deposits slice: credited toward THIS option's total, and versioned with
  // the rest of it. Null or 0 is no deposit -- every option that existed
  // before deposits, whose behaviour must not change.
  //
  // installment_amount above stays the PRE-deposit figure: Financial Need is
  // $3,996 in 6 x $666, and the balance split (4 x $582.67 then 2 x $582.66)
  // is DERIVED by deals/depositAllocation.ts. Storing the derived split here
  // would duplicate the authority.
  deposit_amount?: number | null;
  is_public: boolean;
  // Optional in TS (not just "may be omitted" — it has a real, universal
  // safe default of "standard" applied by both the Postgres column
  // default and its FakeRest mirror), unlike every other Deal field that
  // must be explicit. Read via `pricing_mode ?? "standard"` wherever the
  // distinction matters.
  pricing_mode?: PricingMode;
  // Still offered for NEW selections. A DIFFERENT question from is_public,
  // which asks whether an option is listed to everyone or authorised case by
  // case — Financial Need is is_public false and very much still offered.
  // Retiring an option never cancels an agreement somebody already has: a
  // Deal that selected it keeps it, and is charged what it recorded
  // (20261009120000).
  is_active?: boolean;
  // Which option this one replaced, when an edit to a chosen option became
  // the next version rather than a rewrite. Null for an original.
  replaces_option_id?: Identifier | null;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

export type CohortStatus =
  | "draft"
  | "applications_open"
  | "applications_closed"
  | "active"
  | "completed";

// A single round of a GROUP offer (e.g. a GYU cohort). Individual offers
// never use Cohorts.
export type Cohort = {
  // The round's own Kit tag, optional. When set, a NEW application for this
  // round gets it IN ADDITION to the programme's applicant tag, as a second
  // auditable operation. Changing it affects future applications only.
  kit_tag_id?: number | null;
  kit_tag_name?: string | null;
  offer_id: Identifier;
  name: string;
  status: CohortStatus;
  applications_open_at?: string | null;
  applications_close_at?: string | null;
  program_start_at?: string | null;
  // Authoritative when set; otherwise derived from start + duration.
  program_end_at?: string | null;
  // The round's length as a number and a unit. The parent Offer's own
  // `duration` is free text for display and is never parsed.
  duration_value?: number | null;
  duration_unit?: "weeks" | "months" | null;
  minimum_capacity?: number | null;
  target_capacity?: number | null;
  maximum_capacity?: number | null;
  // Future integration identifiers, not wired up yet.
  slack_channel_id?: string | null;
  calendar_id?: string | null;
  // Acuity/Sales Call Lifecycle slice: the Acuity appointment type whose
  // bookings belong to this Cohort's sales calls (a GYU cohort typically
  // gets its own appointment type/calendar per round). Stable-ID mapping,
  // never a display-name match — see sales-calls/offerCohortAcuityMapping.ts.
  acuity_appointment_type_id?: string | null;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

// Distinct review outcomes (Native Applications slice, §1) — never
// collapsed into a generic Approve/Reject. "approved" means "qualified
// enough for a sales call", not "Leif wants to work with them"; that call
// is still made later, independent of the Opportunity's owner_decision.
// 'denied' and 'waitlist' (Phase 4H) are HISTORICAL-IMPORT-ONLY values — a
// live review action (reviewApplication.ts's ApplicationReviewOutcome,
// deliberately its own narrower type, not derived from this one) can never
// set either. 'denied' preserves a historical "the application was
// declined" fact without asserting a specific modern reason (not the same
// claim as 'not_fit'). 'waitlist' preserves a historical "still on the
// waitlist, no decision made" disposition — deliberately NOT 'pending',
// which drives the live Needs Review queue (useApplicationsGrouped.ts) and
// would wrongly resurface a months-old historical row as needing review
// today.
export type ApplicationStatus =
  | "pending"
  | "approved"
  | "needs_higher_care"
  | "not_fit"
  | "do_not_engage"
  // Willing to work with them, in the other programme. NOT a rejection, and
  // not a statement about which programme they applied for — that stays on
  // offer_id. recommended_offer_id below says which one was recommended.
  | "offered_other_programme"
  // Processed, decided, and answered personally. The outcome is accepted or
  // rejected exactly as above; "bespoke" is the communication mode, which is
  // why there are two values rather than one unresolved "bespoke" state.
  | "bespoke_accepted"
  | "bespoke_denied"
  | "denied"
  | "waitlist";

// A submitted program/coaching application. Approval means "qualified
// enough for a sales call" — it is intentionally independent from the
// Opportunity's owner_decision (whether the owner wants to work with them).
// Record origin. 'public_form' is a live submission and can represent real
// outstanding work; 'historical_import' is a back-filled record of what
// already happened and must never become present-day work, whatever its
// status says.
// Where the record came from. "manual" means Leif created it in the CRM
// herself: no form submission, no questionnaire answers, no Opportunity
// and no review — only that she entered it.
export type ApplicationSource = "public_form" | "historical_import" | "manual";

export type Application = {
  // The canonical person relationship — an Application belongs to a
  // Contact. opportunity_id is the OPTIONAL sales-Opportunity relationship:
  // a legitimate applicant who never entered the pipeline has no Deal, and
  // one is never fabricated to give them a route back to a person.
  contact_id: Identifier;
  opportunity_id?: Identifier | null;
  // Phase 4J, NOT YET deployed: which Offer/Cohort this Application was
  // for/intended, independent of whether a Deal exists — see
  // 01_tables.sql's own column comments on applications.offer_id /
  // intended_cohort_id for the full architecture rationale. Optional here
  // because pre-Phase-4J rows (and the current live schema) don't have
  // these columns yet.
  offer_id?: Identifier | null;
  intended_cohort_id?: Identifier | null;
  // Which programme was recommended INSTEAD, when the decision was to offer
  // the other one. Set only alongside status 'offered_other_programme' (the
  // database constrains the two to agree), and never a substitute for
  // offer_id: what they applied for and what was recommended are two
  // different facts and the page says both.
  recommended_offer_id?: Identifier | null;
  status: ApplicationStatus;
  submitted_at: string;
  // When a human actually reviewed it. NULL on every recovered historical
  // Application, including the 62 that carry a decision: the decision is
  // known, the moment it was made is not, and stamping the import time in
  // would invent it. A decided status with no timestamp is valid history,
  // never "not reviewed".
  reviewed_at?: string | null;
  raw_answers: Record<string, unknown>;
  // Which form version this person filled in. The two recovered Notion
  // forms differ by one clause in one question, so the answers cannot be
  // read correctly without knowing which was asked.
  form_key?: string | null;
  form_label?: string | null;
  summary?: string | null;
  source: ApplicationSource;
  // When the owner brought an IMPORTED Application into current operations.
  //
  // `source` says how a record arrived and never changes; this says whether
  // it is work now. They are different questions, and conflating them is what
  // left a live January 2027 applicant on a page that could not record a
  // decision about her. Null on every record nobody adopted — including every
  // live submission, which never needed adopting.
  crm_adopted_at?: string | null;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

// The AGREED payment schedule for a Deal — a deposit plus a later balance,
// unequal amounts, specific due dates, some already paid. The equal-
// installment snapshot on Deal (selected_payment_total / _installment_count
// / _installment_amount) cannot express those, and flattening them loses the
// arrangement.
//
// Deliberately NOT a transaction ledger. "status: paid" with
// "source: owner_stated" means Leif says it was paid — a different and
// weaker claim than a verified Stripe payment, which is what
// source: "stripe" plus stripe_payment_intent_id means. A database
// constraint keeps the two from being confused.
export type PaymentScheduleItemStatus = "scheduled" | "paid" | "void";
export type PaymentScheduleItemSource =
  | "owner_stated"
  | "stripe"
  | "historical_import";

// One Contact may own several Stripe Customer objects. Mia Cosme paid
// $3,700 as four $925 payments through four different ones, because a new
// Customer was created each time. Email is a discovery hint and never a
// value on this list: every row got here through a checkout, a webhook, an
// import, or Leif confirming it.
export type ContactStripeCustomerVerification =
  | "owner_confirmed"
  | "checkout_session"
  | "webhook"
  | "historical_import";

export type ContactStripeCustomer = {
  contact_id: Identifier;
  stripe_customer_id: string;
  is_primary: boolean;
  verified_by: ContactStripeCustomerVerification;
  note?: string | null;
  linked_at: string;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

// Every Stripe subscription/schedule that has carried one Deal's payment
// plan. Jules Litman-Cleper's first subscription was built with four
// cycles against a six-payment agreement, so it ended early and a
// replacement now carries the last two. One agreement, several objects:
// the ended one is kept because four payments came from it.
export type DealStripePlanObject = {
  deal_id: Identifier;
  stripe_object_id: string;
  object_type: "subscription" | "schedule";
  status?: string | null;
  started_at?: string | null;
  ended_at?: string | null;
  is_current: boolean;
  linked_at: string;
  link_source: string;
  note?: string | null;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

export type DealPaymentScheduleItem = {
  deal_id: Identifier;
  amount: number;
  sequence: number;
  // Null when genuinely unknown — never a placeholder date.
  due_date?: string | null;
  status: PaymentScheduleItemStatus;
  paid_on?: string | null;
  source: PaymentScheduleItemSource;
  // The PaymentIntent that produced this money. Required when `source` is
  // "stripe"; also carried by an owner-stated or imported payment once
  // Stripe is found to be describing the SAME economic payment, so one
  // payment keeps both provenances instead of becoming two rows.
  stripe_payment_intent_id?: string | null;
  verified_by_stripe_at?: string | null;
  // Set on a SCHEDULED obligation once a payment has discharged it. Not
  // unique — one payment may satisfy several obligations — and a satisfied
  // obligation stops counting as future money.
  satisfied_by_payment_intent_id?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

export type EnrollmentStatus =
  | "onboarding"
  | "active"
  | "offboarding"
  | "completed"
  // Terminal, like "completed", and deliberately distinct from it: someone
  // who signed up and then left before finishing did not complete the
  // programme, and saying they did would be a visible falsehood on their
  // own record. Reached only through the historical importer today.
  | "withdrawn"
  // Terminal, and distinct from both: the container ran its course without
  // the client finishing the work and without a formal withdrawal. Neutral
  // by design — it describes the container, not the person.
  | "ended";

// Whether the CRM is supposed to know this Enrollment's onboarding.
//
// Without it, an empty checklist meant three incompatible things at once —
// "nothing is blocking", "nothing is done", and "activation is fine" — one
// per consumer. The Enrollment says which it is, and nobody infers it from
// a row count again.
export type OnboardingTracking =
  // The CRM knows and enforces this checklist. Zero required items is an
  // integrity problem, never a completion.
  | "tracked"
  // Onboarding happened before the checklist existed. Zero rows is valid,
  // and must not render as 0% complete or as broken onboarding.
  | "legacy_untracked";

// The commercial/client lifecycle after a successful sale. At most one per
// Opportunity.
export type Enrollment = {
  opportunity_id: Identifier;
  status: EnrollmentStatus;
  onboarding_tracking: OnboardingTracking;
  start_date?: string | null;
  // Where start_date came from. "owner" is the only value that makes it a
  // canonical Start Week — a date Leif stated. "session_derived" marks the
  // rows back-filled from a client's first booked session, an inference
  // the owner has ruled out; "unknown" a date with no traceable basis.
  // Null only when start_date is null.
  start_date_source?: "owner" | "session_derived" | "unknown" | null;
  end_date?: string | null;
  // Did the client's testimonial arrive? The one authoritative answer.
  // Null is truthful even once both asks are spent — exhausting the
  // follow-ups never means it was received.
  testimonial_received_at?: string | null;
  // Set when Leif deliberately included this one Enrollment despite its
  // Offer's activation boundary excluding it. Never set in bulk.
  testimonial_sequence_opted_in_at?: string | null;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

// Contracts + Onboarding slice: the offer-specific requirement catalog —
// few rows, changes rarely, managed via migration (no admin UI in v1, same
// posture as OfferPaymentOption). Never read by the UI directly; only the
// Won-transition seeding logic (handle_deal_won() / its FakeRest mirror)
// reads this, to snapshot label/task_text_template/is_required onto each
// new Enrollment's own enrollment_onboarding_items rows.
export type OnboardingRequirementTemplate = {
  offer_id: Identifier;
  key: string;
  label: string;
  task_text_template: string;
  is_required: boolean;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

// 'sent' is only ever used by the 'contract' item (not_sent -> sent ->
// done, UI-relabeled "Signed" for that one row) — every other item goes
// straight pending -> done. See enrollment_onboarding_items' own schema
// comment for why this is one shared enum rather than a per-requirement
// column.
// "retired" is a requirement that stopped applying when the client changed
// programmes (20260926010000). It is history: it never counts toward
// completion and never surfaces as work, and it is never deleted.
export type EnrollmentOnboardingItemStatus =
  | "pending"
  | "sent"
  | "done"
  | "retired";

// One row per (Enrollment x applicable requirement) — Contracts +
// Onboarding slice. label/is_required are snapshotted at creation time
// from onboarding_requirement_templates (never a live reference), so a
// later template edit never rewrites an already-created Enrollment's own
// checklist history.
export type EnrollmentOnboardingItem = {
  enrollment_id: Identifier;
  requirement_key: string;
  label: string;
  // Snapshotted alongside label — only ever read again by
  // reopenOnboardingItem.ts, when it needs to recreate a Task from
  // scratch (the original was cancelled, not merely completed).
  task_text_template: string;
  is_required: boolean;
  sort_order: number;
  status: EnrollmentOnboardingItemStatus;
  completed_at?: string | null;
  external_ref?: string | null;
  // Withdrawn when the client changed programmes: kept as history, never
  // counted as work and never deleted (20260926010000).
  retired_at?: string | null;
  retired_from_offer_id?: Identifier | null;
  // Which offer template this row came from. Null on rows created before
  // programme transfers existed — never inferred from the Opportunity's
  // current offer, which is the mistake that produced Jenna Smith's state.
  source_offer_id?: Identifier | null;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

// Client Offboarding slice: the offboarding mirror of
// OnboardingRequirementTemplate above — same posture (no admin UI,
// managed via migration), same snapshot-at-transition philosophy. Read
// only by handle_enrollment_offboarding_started() / its FakeRest mirror,
// which snapshots label/task_text_template/is_required onto each
// Enrollment's own enrollment_offboarding_items rows the moment
// offboarding genuinely begins.
export type OffboardingRequirementTemplate = {
  offer_id: Identifier;
  key: string;
  label: string;
  task_text_template: string;
  is_required: boolean;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

// Simpler than EnrollmentOnboardingItemStatus's own pending/sent/done —
// no offboarding requirement in this slice has a meaningful intermediate
// state.
export type EnrollmentOffboardingItemStatus = "pending" | "done";

// One row per (Enrollment x applicable offboarding requirement) — Client
// Offboarding slice. label/task_text_template/is_required are
// snapshotted at creation time from offboarding_requirement_templates
// (never a live reference), so a later template edit never rewrites an
// Enrollment whose offboarding has already started.
export type EnrollmentOffboardingItem = {
  enrollment_id: Identifier;
  requirement_key: string;
  label: string;
  task_text_template: string;
  is_required: boolean;
  sort_order: number;
  status: EnrollmentOffboardingItemStatus;
  completed_at?: string | null;
  external_ref?: string | null;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

// Client Offboarding slice: the smallest append-only audit trail for
// Enrollment lifecycle transitions — answers "when did offboarding
// begin"/"when did this Enrollment become completed" without a
// generalized event-sourcing system. Mirrors DealStageEvent's own shape.
export type EnrollmentStatusEvent = {
  enrollment_id: Identifier;
  status: EnrollmentStatus;
  entered_at: string;
  created_at: string;
} & Pick<RaRecord, "id">;

// Scholarship Pricing + Capacity slice: the single authoritative
// representation of scholarship-slot ownership for an Offer — one row per
// Offer (created lazily on first grant). `holder_deal_id` set means an
// outstanding scholarship offer (Deal granted, not yet Won); `holder_
// enrollment_id` set instead means a current scholarship Enrollment
// (onboarding/active/offboarding); both null means free; both set is
// impossible. Never written directly by the UI — only by the Postgres
// triggers (handle_deal_saved()/handle_deal_won()/handle_enrollment_
// scholarship_slot_transition()) and their FakeRest mirror
// (scholarshipSlotValidation.ts).
export type ScholarshipSlot = {
  offer_id: Identifier;
  holder_deal_id?: Identifier | null;
  holder_enrollment_id?: Identifier | null;
  reserved_at?: string | null;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

export type ScholarshipSlotEventType =
  | "scholarship_granted"
  | "scholarship_released"
  | "deal_converted_to_enrollment"
  | "enrollment_completed_slot_released"
  | "slot_reclaimed_after_backward_lifecycle_correction";

// Append-only audit history of every scholarship_slots transition —
// mirrors DealStageEvent/EnrollmentStatusEvent's own "current-state table +
// companion event log" convention. Never read to determine capacity, only
// to answer "who held this Offer's scholarship slot, and when."
export type ScholarshipSlotEvent = {
  offer_id: Identifier;
  deal_id?: Identifier | null;
  enrollment_id?: Identifier | null;
  event_type: ScholarshipSlotEventType;
  occurred_at: string;
  created_at: string;
} & Pick<RaRecord, "id">;

// Everything OpportunitySource carries, plus "manual": an entry Leif
// created by hand in the CRM, which is a truthful origin rather than an
// unknown one.
// `public_form` mirrors the value 20261222130000 added to
// waitlist_entries_source_check: until The Practice there was no form that
// could reach a waitlist, so every place arrived by hand or by import. It
// is the same word applications.source already uses for the same idea.
export type WaitlistEntrySource = OpportunitySource | "manual" | "public_form";

// One Leif action: "my calendar is open again, this group should book".
// A durable business event, not an email feature — Gmail later becomes a
// DELIVERY MECHANISM attached to these records.
export type WaitlistInvitationBatchStatus =
  | "prepared"
  | "sending"
  | "completed"
  | "cancelled";

export type WaitlistInvitationBatch = {
  offer_id: Identifier;
  cohort_id?: Identifier | null;
  label?: string | null;
  status: WaitlistInvitationBatchStatus;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

// Per-person, because delivery and booking outcomes differ person by
// person: one failed send must never mark anyone else invited.
export type WaitlistInvitationStatus =
  | "prepared"
  | "sent"
  | "failed"
  | "cancelled";

// "manual" = Leif sent it himself and is recording that; "gmail" = the
// future integration delivered it. Never guessed.
export type WaitlistInvitationDeliveryMethod = "manual" | "gmail";

export type WaitlistInvitation = {
  batch_id: Identifier;
  waitlist_entry_id: Identifier;
  contact_id: Identifier;
  status: WaitlistInvitationStatus;
  delivery_method?: WaitlistInvitationDeliveryMethod | null;
  prepared_at: string;
  sent_at?: string | null;
  failed_at?: string | null;
  failure_reason?: string | null;
  // What makes "has this person booked since we asked?" — and therefore
  // "is a no-booking follow-up still eligible?" — answerable.
  booked_sales_call_id?: Identifier | null;
  booked_at?: string | null;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

export type WaitlistEntryStatus =
  | "waiting"
  | "invited"
  | "converted"
  | "removed";

// A person waiting for space/timing in a program, independent of the
// active sales pipeline (Waitlists slice, §1/§2) — see
// supabase/schemas/01_tables.sql for the full product-model rationale.
// cohort_id null means an Offer-level entry ("wants GYU generally" /
// "wants 1:1 when an opening opens up"); set, it means a specific Cohort.
export type WaitlistEntry = {
  contact_id: Identifier;
  offer_id: Identifier;
  cohort_id?: Identifier | null;
  status: WaitlistEntryStatus;
  joined_at: string;
  desired_timing?: string | null;
  notes?: string | null;
  // Leif's manual ordering signal, not a strict FIFO queue (§14).
  priority?: number | null;
  // Marketing attribution (how they found Leif), plus "manual" for an entry
  // Leif created by hand in the CRM — the same record-origin meaning
  // sales_calls.source and client_sessions.source already give that value.
  source?: WaitlistEntrySource | null;
  invited_at?: string | null;
  converted_at?: string | null;
  // The Opportunity this entry became, once converted (§12).
  converted_opportunity_id?: Identifier | null;
  removed_at?: string | null;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

// "workshops_only" (Acuity/Sales Call Lifecycle slice) is a genuine exit
// from the LE/GYU sales pipeline but explicitly NOT a lost sale — the
// owner would work with this person, just not in this program. Kept
// distinct from "lost" so later analytics never conflates the two (see
// deals.owner_decision = "workshops_only", set together with this).
// Acuity/Sales Call Lifecycle slice: the durable current-state record for a
// sales call/appointment, one row per LOGICAL appointment — a reschedule
// updates this row (never creates a second one), so it can never look like
// two independent calls in later conversion analytics. `opportunity_id` is
// nullable: a booking that can't be safely matched to exactly one active
// Opportunity is preserved with opportunity_id = null (see sales-calls/
// matchAcuityBooking.ts) rather than guessed, and surfaced via a "Resolve
// Sales Call" task (sales-calls/resolveSalesCallTask.ts) rather than
// silently buried. `contact_id` is always resolved (normalized-email
// match-or-create, same principle as Native Application Intake).
//
// Individual lifecycle facts (booked/rescheduled/cancelled/attendance
// recorded, with occurred_at and whatever old/new values are relevant) are
// preserved separately in SalesCallEvent — this row is only ever the
// current/summary state, never the history itself.
export type SalesCallStatus = "booked" | "completed" | "cancelled";
export type SalesCallAttendance = "attended" | "no_show";
export type SalesCallSource = "acuity" | "manual";

export type SalesCallSchedulePrecision = "exact" | "date_only";

export type SalesCall = {
  opportunity_id?: Identifier | null;
  contact_id: Identifier;
  status: SalesCallStatus;
  // The DAY, always present in the database (NOT NULL there). Optional here
  // only so the many existing fixtures predating it still typecheck; read it
  // as `scheduled_on ?? scheduled_at` and the precision as
  // `schedule_precision ?? "exact"`, which is what every pre-existing row is.
  scheduled_on?: string;
  // "exact" — a real appointment, both timestamps below are set.
  // "date_only" — a historical call whose clock time no source ever
  // recorded. Both timestamps are null, because midnight, noon or any
  // other placeholder would state a time that never existed. Nothing may
  // render a time for such a call.
  schedule_precision?: SalesCallSchedulePrecision;
  // Set once at creation, never updated — the very first time this was
  // scheduled, independent of any later reschedule.
  original_scheduled_at: string | null;
  // The current/latest scheduled time. Mirrored onto the owning
  // Opportunity's `sales_call_at` (a denormalized convenience field) by
  // the sales_calls "afterSave" sync — see providers/fakerest/
  // dataProvider.ts and, for production, the sync_deal_sales_call_at()
  // trigger.
  scheduled_at: string | null;
  reschedule_count: number;
  last_rescheduled_at?: string | null;
  cancelled_at?: string | null;
  // Always a human/CRM action (Complete Sales Call), never inferred from
  // Acuity — an appointment's time having passed does not prove attendance
  // (Acuity's own no-show flag requires an admin to set it there too).
  attendance?: SalesCallAttendance | null;
  attendance_recorded_at?: string | null;
  // Optional free text: what Leif made of THIS call. Per episode, never per
  // Opportunity — a rebooked call is a different conversation. Written in the
  // same transaction as the rest of the outcome by
  // complete_attended_sales_call(); never backfilled, so null on history.
  impressions?: string | null;
  source: SalesCallSource;
  acuity_appointment_id?: string | null;
  acuity_appointment_type_id?: string | null;
  // Unmatched Sales Call Resolution slice: distinct from opportunity_id —
  // "deliberately not a sales situation" is a different durable state than
  // "not yet resolved", never overloaded onto the same null. Set together;
  // opportunity_id stays null forever once dismissed_at is set.
  dismissed_at?: string | null;
  // When somebody established that nobody knows what happened on this
  // call. NULL on the 166 attendance-less historical calls, which are not
  // open questions — the result was recorded as pipeline stage instead.
  // This, not the existence of a Task, is what makes the question durable.
  resolution_requested_at?: string | null;
  dismissal_reason?: string | null;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

export type SalesCallEventKind =
  | "booked"
  | "rescheduled"
  | "cancelled"
  | "attendance_recorded"
  // Unmatched Sales Call Resolution slice.
  | "opportunity_attached"
  | "dismissed"
  // Sales Call Workflow Part 2: a human changed an already-recorded
  // result. The original "attendance_recorded" row is never rewritten.
  | "outcome_corrected"
  // A cancel/rebook whose recorded result was moved from the cancelled
  // original booking to the rebooked call that happened. Written on both
  // episodes, each naming the other (20261112140000).
  | "result_reconciled";

// The append-only lifecycle history a SalesCall's current-state row can't
// hold on its own (Acuity/Sales Call Lifecycle slice, per Leif's own
// decision: durable individual events, not just a reschedule_count +
// last_rescheduled_at summary). Deliberately NOT a generalized event-
// sourcing log — SalesCall stays the easy current-state record this app
// reads from everywhere; this table exists only so multiple reschedules
// don't collapse into a single count.
export type SalesCallEvent = {
  sales_call_id: Identifier;
  kind: SalesCallEventKind;
  occurred_at: string;
  // Only set for kind = "rescheduled".
  previous_scheduled_at?: string | null;
  new_scheduled_at?: string | null;
  // Only set for kind = "attendance_recorded".
  attendance?: SalesCallAttendance | null;
  // Only set for kind = "dismissed".
  dismissal_reason?: string | null;
  // Only set for kind = "outcome_corrected": the before/after facts of one
  // correction, over attendance, owner_decision, prospect_decision,
  // follow_up_date and impressions (plus the resulting stage/outcome).
  correction?: SalesCallCorrectionAudit | null;
  created_at: string;
} & Pick<RaRecord, "id">;

export type SalesCallCorrectedFacts = {
  attendance: SalesCallAttendance | null;
  owner_decision: OpportunityOwnerDecision | null;
  prospect_decision: OpportunityProspectDecision | null;
  follow_up_date: string | null;
  impressions: string | null;
  stage: string | null;
  outcome: OpportunityOutcome | null;
};

export type SalesCallCorrectionAudit = {
  before: SalesCallCorrectedFacts;
  after: SalesCallCorrectedFacts;
};

export type ClientSessionStatus = "booked" | "cancelled" | "completed";
export type ClientSessionSource = "acuity" | "manual";

// Client + Session Operations slice: one row per real paid-client
// appointment (e.g. The Living Example's recurring 1:1 sessions) — the
// session ledger foundation. A deliberately separate concept from
// SalesCall (a different business event — delivering already-bought
// service, not deciding whether to buy), never sharing matching/lifecycle
// logic with it.
//
// Cadence correction (human acceptance found the original "Mark
// Completed" model wrong for how Leif actually runs the offer): a booked
// session is assumed attended BY DEFAULT — Acuity can't prove attendance
// either way, so a manual completion click added friction without adding
// certainty. 'completed' status/completed_at are retired; no_show_at is
// the only exception a human ever records (see markClientSessionNoShow.ts
// / reverseClientSessionNoShow.ts).
export type ClientSession = {
  contact_id: Identifier;
  // Nullable: zero or 2+ legitimately-matching active Enrollments must
  // never be guessed at — see sessions/matchClientSessionEnrollment.ts.
  // The appointment is preserved as a real fact either way.
  enrollment_id?: Identifier | null;
  // Always resolved from the Acuity appointment-type mapping at booking
  // time — never derived through a possibly-null enrollment_id.
  offer_id: Identifier;
  status: ClientSessionStatus;
  scheduled_at: string;
  reschedule_count: number;
  last_rescheduled_at?: string | null;
  cancelled_at?: string | null;
  // Explicit, reversible exception: a booked session that did NOT happen.
  // Distinct from cancelled_at (the appointment was called off ahead of
  // time) — a no-show is a booking that stood but wasn't kept.
  no_show_at?: string | null;
  source: ClientSessionSource;
  acuity_appointment_id?: string | null;
  acuity_appointment_type_id?: string | null;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

export type ClientSessionEventKind =
  | "booked"
  | "rescheduled"
  | "cancelled"
  | "no_show"
  | "no_show_reversed";

// Append-only lifecycle history, same rationale as SalesCallEvent —
// multiple reschedules/a no-show followed by a correction must never
// collapse into a single summary field.
export type ClientSessionEvent = {
  client_session_id: Identifier;
  kind: ClientSessionEventKind;
  occurred_at: string;
  // Only set for kind = "rescheduled".
  previous_scheduled_at?: string | null;
  new_scheduled_at?: string | null;
  created_at: string;
} & Pick<RaRecord, "id">;

// Client + Session Operations cadence correction: one row per real Google
// Calendar event ingested from Leif's "Year Planning" calendar whose
// title marks it as an open-for-1:1s window (see
// sync_year_planning_calendar's own matching comment for the real
// observed title variance — "1:1s", "1:1 week", "1:1", "1:1s add"). The
// CRM never writes back to the calendar — this is read-only ingestion,
// the authoritative source for "which weeks was Leif actually open" in
// place of an assumed 3-arbitrary-weeks-per-month.
export type ExpectedSessionWindow = {
  offer_id: Identifier;
  external_calendar_id: string;
  external_event_id: string;
  raw_title: string;
  // Date-only (Google's own all-day-event semantics) — window_end is
  // EXCLUSIVE, never reinterpreted as inclusive.
  window_start: string;
  window_end: string;
  // Soft-delete: this event disappeared from a later sync pass.
  deleted_at?: string | null;
  synced_at: string;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

export type ClientSessionCadenceClassification =
  | "known_skip"
  | "rescheduled"
  | "missed_ghosted";

// Service Period model correction: the durable, per-Enrollment
// ASSIGNMENT of a shared ExpectedSessionWindow into that Enrollment's own
// sequential 12-slot cadence (Service Period = ceil(ordinal / 3), never
// stored — pure derived arithmetic). Assigned append-only by
// sync_year_planning_calendar's own assignment pass, in the
// chronological order qualifying windows are discovered — never
// reassigned/renumbered once created. Snapshots window_start/window_end/
// raw_title at assignment time (same "historical integrity from a
// snapshot" convention as Deal.offer_name_snapshot) so an already-
// assigned slot's own dates and Service Period membership are frozen
// against a LATER edit to the source calendar event — see this slice's
// own report for the historical-stability reasoning. source_window_id is
// kept for traceability only, never re-read for display or fulfillment-
// matching once assigned.
export type EnrollmentExpectedSession = {
  enrollment_id: Identifier;
  source_window_id: Identifier;
  ordinal: number;
  window_start: string;
  window_end: string;
  raw_title: string;
  created_at: string;
} & Pick<RaRecord, "id">;

// Client + Session Operations cadence correction: the resolvable
// exception row — mirrors SalesCall's own "the record IS the alert"
// shape. One row per (active Enrollment, assigned session slot) pair —
// created either by the calendar sync's own detection pass (a closed
// slot with no fulfilling session) or synchronously the moment a
// fulfilling session is marked No-show. classification/resolved_at both
// null means still unresolved and surfaced via its own linked Task on
// the Dashboard's existing Needs Attention section (see
// Task.cadence_issue_id).
//
// State-machine correction: this is the CURRENT state, always mutable —
// resolved_at set with classification null means "resolved because
// fulfillment was restored" (an auto-resolve), distinct from a real
// human classification; a human classification can be changed or
// reopened/cleared. See ClientSessionCadenceIssueEvent for the durable
// history of every transition.
export type ClientSessionCadenceIssue = {
  enrollment_id: Identifier;
  enrollment_expected_session_id: Identifier;
  classification?: ClientSessionCadenceClassification | null;
  note?: string | null;
  resolved_at?: string | null;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

export type ClientSessionCadenceIssueEventKind =
  | "created"
  | "resolved"
  | "reclassified"
  | "reopened";

// Append-only history for ClientSessionCadenceIssue above — same
// rationale as ClientSessionEvent/SalesCallEvent: a classification
// changed (or reopened) more than once must never collapse into a
// single summary field.
export type ClientSessionCadenceIssueEvent = {
  cadence_issue_id: Identifier;
  kind: ClientSessionCadenceIssueEventKind;
  // The classification AS OF this event (kind = "resolved" or
  // "reclassified") — null for "created"/"reopened".
  classification?: ClientSessionCadenceClassification | null;
  note?: string | null;
  occurred_at: string;
  created_at: string;
} & Pick<RaRecord, "id">;

export type OpportunityOutcome =
  | "nurture"
  | "needs_higher_care"
  | "not_fit"
  | "lost"
  | "workshops_only";

export type OpportunityOwnerDecision =
  | "would_work_with"
  | "workshops_only"
  | "do_not_engage";

// Only meaningful when owner_decision = "would_work_with".
// "ghosted" is a decision the prospect made by not making one: they did
// not say no, they said nothing, and that difference decides whether Leif
// ever writes to them again. Matches deals_prospect_decision_check.
export type OpportunityProspectDecision = "yes" | "thinking" | "no" | "ghosted";

export type OpportunitySource =
  | "instagram"
  | "referral"
  | "podcast"
  | "workshop"
  | "substack"
  | "google"
  | "other";

export type OpportunityEntryPath =
  | "instagram_conversation"
  | "sales_page"
  // The native public application form (Native Application Intake slice,
  // §9) — distinct from 'sales_page' (an outbound sales-page visit).
  | "application_form"
  | "other";

// The `deals` table/resource now models a Leif Opportunity: a specific
// possible purchase belonging to exactly one Contact. Kept as "Deal" in code
// (table name, resource key, file names) to keep this proof slice's diff
// contained; user-facing copy says "Opportunity" throughout.
export type Deal = {
  name: string;
  company_id?: Identifier | null;
  contact_id: Identifier;
  // Deal-specific, agency-style categorization; unused by Leif's Opportunity
  // forms but left on the type/table so existing rows and the settings
  // category manager don't break.
  category?: string | null;
  offer_id: Identifier;
  // Only set for a group Offer, and only to a Cohort belonging to that same
  // Offer (enforced server-side, see handle_deal_saved()).
  cohort_id?: Identifier | null;
  // Scholarship Pricing + Capacity slice: an explicit pricing mode Leif
  // grants via Deal edit (never at creation, never client-derivable).
  // Frozen immutable the instant this Deal reaches Won. Granting/releasing
  // atomically claims/frees this Offer's single scholarship_slots row —
  // never a UI-only capacity check (see grantScholarshipPricing.ts /
  // releaseScholarshipReservation.ts).
  // Optional in TS (not just "may be omitted" — it has a real, universal
  // safe default of "standard" applied by both the Postgres column
  // default and its FakeRest mirror), unlike every other Deal field that
  // must be explicit. Read via `pricing_mode ?? "standard"` wherever the
  // distinction matters.
  pricing_mode?: PricingMode;
  stage: string;
  outcome?: OpportunityOutcome | null;
  // Why this Opportunity left the active pipeline. Complements outcome
  // rather than replacing it — see deals/pipelineExit.ts.
  exit_reason?: string | null;
  exit_note?: string | null;
  owner_decision?: OpportunityOwnerDecision | null;
  prospect_decision?: OpportunityProspectDecision | null;
  follow_up_date?: string | null;
  // Next scheduled sales call, if any — one ingredient of the future
  // "Next Up" surface, alongside follow_up_date and Enrollment/Cohort dates.
  sales_call_at?: string | null;
  source?: OpportunitySource | null;
  entry_path?: OpportunityEntryPath | null;
  description?: string | null;
  amount: number;
  // Commercial snapshot captured at save time, so a later change to the
  // Offer/payment option never rewrites historical sales context.
  offer_name_snapshot?: string | null;
  offer_price_snapshot?: number | null;
  selected_payment_option_id?: Identifier | null;
  selected_payment_total?: number | null;
  selected_installment_count?: number | null;
  selected_installment_amount?: number | null;
  // Deposits slice: the fourth commercial snapshot field, for the same
  // reason as the three above it -- a later catalogue edit must not be able
  // to reinterpret an agreement somebody already made, and the BALANCE is
  // derived from this (agreed total minus this). Reading the deposit from
  // the catalogue while reading the total from here could compute a balance
  // from two different versions of one agreement. Null means no deposit was
  // agreed, which is every Deal that existed before deposits.
  selected_deposit_amount?: number | null;
  // Payment domain foundation slice: the opaque public token the
  // personalized Offer Page resolves by — never the Deal's own sequential
  // id. Generated once, when the Deal first reaches Committed.
  offer_page_token?: string | null;
  // First time the Offer Page was actually opened with a valid token, if
  // ever. Never touched again after the first open.
  offer_page_opened_at?: string | null;
  // Stripe test-mode integration slice: minimal identifiers to observe and
  // safely re-enter the payment/schedule-adoption sequence. See
  // supabase/schemas/01_tables.sql's own comment for the exact rationale —
  // never raw card/bank data, and the schedule's own configuration state
  // is deliberately not persisted here (derived live from Stripe instead).
  stripe_checkout_session_id?: string | null;
  stripe_subscription_id?: string | null;
  stripe_subscription_schedule_id?: string | null;
  // Non-null when payment truth is uncertain and a human must look. Never
  // set by inference alone: it means the evidence conflicts, is
  // incomplete, or was found on a Stripe Customer this Contact is not
  // linked to. Deliberately NOT the same as "no payment found" — see
  // deals/paymentStatus.ts.
  payment_review_reason?: string | null;
  // Machine-readable counterpart to payment_review_reason, so the UI can
  // render the question against current figures rather than against
  // amounts frozen into a sentence.
  payment_review_code?: string | null;
  // An explicit statement that a valid payment arrangement exists outside
  // Stripe. Never inferred from a scheduled ledger row.
  payment_setup_confirmed_at?: string | null;
  payment_setup_source?: string | null;
  selected_payment_total_source?: string | null;
  created_at: string;
  updated_at: string;
  archived_at?: string | null;
  // Not collected in the create/edit UI (Programs + Opportunity UX slice,
  // §4) — kept nullable for compatibility with existing rows and any future
  // "Next Up" surface built on real events, not a fabricated date.
  expected_closing_date?: string | null;
  sales_id: Identifier;
  index: number;
  // Kanban queue-ordering slice: when this Opportunity entered its CURRENT
  // stage — set exactly once per genuine stage change (see
  // set_deal_stage_entered_at() / providers/fakerest/dataProvider.ts's
  // "deals" hooks), never by an unrelated field edit, a note, or metadata
  // change. Kanban columns sort on this, oldest first. Full transition
  // history (including earlier stages) lives separately in
  // DealStageEvent — the same current-state/history split as SalesCall/
  // SalesCallEvent above.
  stage_entered_at: string;
} & Pick<RaRecord, "id">;

// Append-only history of every genuine stage transition an Opportunity has
// made (Kanban queue-ordering slice) — mirrors SalesCallEvent's role for
// Deal.stage_entered_at. Deliberately narrow: preserves stage transitions
// only, not a general audit log of every field change.
export type DealStageEvent = {
  opportunity_id: Identifier;
  stage: string;
  entered_at: string;
  created_at: string;
} & Pick<RaRecord, "id">;

export type DealNote = {
  deal_id: Identifier;
  text: string;
  date: string;
  sales_id: Identifier;
  attachments?: AttachmentNote[];

  // This is defined for compatibility with `ContactNote`
  status?: undefined;
} & Pick<RaRecord, "id">;

// Leif's own thinking about one Application, while he reviews it. Same
// shape as DealNote; the `status` compatibility field is likewise absent
// because an Application note has no status of its own.
export type ApplicationNote = {
  application_id: Identifier;
  text: string;
  date: string;
  sales_id: Identifier;
  attachments?: AttachmentNote[];

  // Defined for compatibility with `ContactNote`, as DealNote does.
  status?: undefined;
} & Pick<RaRecord, "id">;

export type Tag = {
  id: number;
  name: string;
  color: string;
};

export type TaskStatus = "pending" | "waiting" | "completed" | "cancelled";

export type Task = {
  contact_id: Identifier;
  type: string;
  text: string;
  due_date: string;
  // NULL on rows that predate the column. Their real creation time is
  // unknown, and defaulting them to "now" would manufacture history.
  created_at?: string | null;
  // The sales attempt this Task belongs to, where it belongs to one.
  // Routing used to guess it from the Contact, which works until somebody
  // has two Opportunities. NULL is an honest gap, not a default.
  opportunity_id?: Identifier | null;
  // The Application a review Task is about, and its dedupe target.
  application_id?: Identifier | null;
  done_date?: string | null;
  // Kept in sync with done_date (see dataProvider's "tasks" lifecycle hook):
  // completing/uncompleting via the checkbox toggles both. "waiting" and
  // "cancelled" are set explicitly via the task form. Tasks are reminders,
  // never sales-status controls — this field never mutates, and is never
  // mutated by, Opportunity/Application state. ONE deliberate exception
  // (Contracts + Onboarding slice): completing/reopening a Task linked to
  // onboarding_item_id below IS mirrored onto that one Enrollment
  // checklist item — see sync_onboarding_item_from_task() — cancelling
  // never is (the checklist stays the durable source of truth).
  status?: TaskStatus;
  sales_id?: Identifier;
  // Contracts + Onboarding slice: Task points AT its business context —
  // nullable, only ever set for auto-created onboarding_item Tasks (every
  // other type still resolves via the existing contact_id heuristic in
  // useTaskActionDestination.ts). onboarding_item_id is only ever set
  // together with a matching enrollment_id (see
  // set_task_enrollment_id_consistency()).
  enrollment_id?: Identifier | null;
  onboarding_item_id?: Identifier | null;
  // Client Offboarding slice: the offboarding mirror of
  // onboarding_item_id above — same "points AT its context" pattern,
  // never set together with onboarding_item_id on the same Task.
  offboarding_item_id?: Identifier | null;
  // Unmatched Sales Call Resolution slice: only ever set for
  // resolve_sales_call Tasks — a returning Contact can have more than one
  // unresolved booking at once, so contact_id alone can't disambiguate
  // which one this Task is about.
  sales_call_id?: Identifier | null;
  // Client + Session Operations cadence correction: only ever set for
  // resolve_client_session_cadence Tasks — an active Enrollment can have
  // more than one unresolved cadence week at once.
  cadence_issue_id?: Identifier | null;
} & Pick<RaRecord, "id">;

export type ActivityCompanyCreated = {
  type: typeof COMPANY_CREATED;
  company_id: Identifier;
  company: Company;
  sales_id: Identifier;
  date: string;
} & Pick<RaRecord, "id">;

export type ActivityContactCreated = {
  type: typeof CONTACT_CREATED;
  company_id: Identifier;
  sales_id?: Identifier;
  contact: Contact;
  date: string;
} & Pick<RaRecord, "id">;

export type ActivityContactNoteCreated = {
  type: typeof CONTACT_NOTE_CREATED;
  sales_id?: Identifier;
  contactNote: ContactNote;
  date: string;
} & Pick<RaRecord, "id">;

export type ActivityDealCreated = {
  type: typeof DEAL_CREATED;
  // Opportunities are no longer required to have a company (they now belong
  // to exactly one Contact); keep this optional to match Deal.company_id.
  company_id?: Identifier | null;
  sales_id?: Identifier;
  deal: Deal;
  date: string;
};

export type ActivityDealNoteCreated = {
  type: typeof DEAL_NOTE_CREATED;
  sales_id?: Identifier;
  dealNote: DealNote;
  date: string;
};

export type Activity = RaRecord &
  (
    | ActivityCompanyCreated
    | ActivityContactCreated
    | ActivityContactNoteCreated
    | ActivityDealCreated
    | ActivityDealNoteCreated
  );

export interface RAFile {
  src: string;
  title: string;
  path?: string;
  rawFile: File;
  type?: string;
}

export type AttachmentNote = RAFile;

export interface LabeledValue {
  value: string;
  label: string;
}

export type DealStage = LabeledValue;

export interface NoteStatus extends LabeledValue {
  color: string;
}

export interface ContactGender {
  value: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

// One question as it was actually asked, and the answer as it was actually
// written.
//
// The question text lives HERE rather than being reconstructed from
// answerLabels.ts at render time, because a labels file describes today's
// form and has nothing truthful to say about what somebody was asked in
// 2026. Immutable once written: corrections mean re-materialising from the
// preserved source snapshot, never editing the row.
export type ApplicationResponse = {
  application_id: Identifier;
  // Order as the form presented it, from the source's own column order.
  position: number;
  // Present for native submissions; NULL for recovered history, where no
  // key ever existed — only wording.
  question_key?: string | null;
  question_text: string;
  // NULL means asked and left blank, which is not the same as not asked.
  answer_text?: string | null;
  answered: boolean;
  source_snapshot_id?: Identifier | null;
  materialized_at: string;
} & Pick<RaRecord, "id">;

// The append-only history of a client changing programmes (20260926010000).
// Narrow and per-fact, the same shape as DealStageEvent and the outcome
// events — before this there was no record of an offer change at all, which
// is why Jenna Smith's move from Growing Yourself Up to The Living Example
// left no trace but a stale checklist.
export type DealOfferEvent = {
  opportunity_id: Identifier;
  // The Enrollment that moved. Null for a pre-Enrollment change, which stays
  // an ordinary edit and writes no event.
  enrollment_id?: Identifier | null;
  from_offer_id: Identifier;
  to_offer_id: Identifier;
  // When the programme change itself happened. Null only for a reconstructed
  // event whose original moment nothing recorded — a repair does not borrow its
  // own clock to fill that in. recorded_at is always when the row was written.
  occurred_at: string | null;
  recorded_at: string;
  // "edit": the programme was changed directly before the client was
  // enrolled, which used to leave no row at all (20261123120000).
  source: "app" | "edit" | "migration" | "reconstructed";
  note?: string | null;
} & Pick<RaRecord, "id">;

// One logical operation this application still owes Leif's Kit account: the
// programme tag it earned by arriving, or the outcome tag it earned by being
// decided. Written only by the database (enqueue_kit_application_sync, through
// the two triggers on applications) and updated only by the kit_sync Edge
// Function, which is the one thing holding the credential — read-only to every
// browser session, which is what makes "nothing in the UI can name a Kit tag"
// structurally true. See supabase/migrations/20260928200000.
export type KitSyncOperationStatus =
  | "pending"
  | "processing"
  | "succeeded"
  | "failed";

export type KitSyncFailureClass =
  | "auth"
  | "rejected"
  | "rate_limited"
  | "provider_unavailable"
  | "network"
  | "not_configured"
  | "unknown";

// Which Kit tag a programme's applications and decisions mean. Owner-editable
// through set_program_kit_tag() and readable by the CRM so a Programme page can
// show what it uses; never writable from a browser, so nothing can PATCH an
// arbitrary number into the mapping that decides a future applicant's email.
export type KitTagMapping = {
  offer_id: Identifier;
  // Every event a programme can map, including the decision events and the
  // waitlist invitation. It had drifted to the first four and stayed
  // compiling because nothing read it narrowly.
  event: KitTagEvent;
  kit_tag_id: number;
  kit_tag_name: string;
  // What happens AFTER this tag lands. Owner-stated, because Kit knows and
  // the CRM cannot read it. Defaults to 'none': an uncharacterised mapping
  // must never invent an obligation for Leif.
  followup_mode?: "none" | "manual_email" | "kit_automation";
  // The automation's own name, a SEPARATE external identifier from the
  // tag's — GYU's tag is GYU-NeedsHigherCare and its automation is
  // GYU_NeedsHigherCare. Never derived from kit_tag_name.
  automation_name?: string | null;
  created_at: string;
} & Pick<RaRecord, "id">;

export type KitSyncOperation = {
  // Null for a person-level manual tag, which is about the human rather than
  // any one application; set when the request was started from one.
  application_id: Identifier | null;
  contact_id: Identifier;
  kind: "applicant" | "cohort" | "decision" | "manual";
  // Automatic work followed from an application event; manual work is Leif
  // asking for a tag on a person, and says who asked.
  origin: "automatic_application" | "manual_owner";
  requested_by: string | null;
  // Normalized at enqueue time by the same rule the receipt path uses, so a
  // later edit to the Contact cannot silently retarget work already owed.
  email: string;
  // Resolved at enqueue time and then frozen: if a programme is retagged in
  // Kit tomorrow, what this row already sent stays truthfully recorded.
  kit_tag_id: number;
  kit_tag_name: string;
  status: KitSyncOperationStatus;
  attempts: number;
  last_attempt_at: string | null;
  succeeded_at: string | null;
  failed_at: string | null;
  failure_class: KitSyncFailureClass | null;
  failure_reason: string | null;
  // Evidence, not identity — the canonical person-to-Kit link is
  // contact_external_identities (provider = 'kit'). A row may not call itself
  // succeeded without this, by database constraint.
  kit_subscriber_id: string | null;
  created_at: string;
  updated_at: string;
} & Pick<RaRecord, "id">;

// A public Practice signup the CRM deliberately would not act on: an
// address more than one Contact owns, or one Leif previously removed from
// the waitlist. Neither is an error and neither is applied automatically —
// see supabase/migrations/20261222130000 and waitlist/PracticeSignupReviews.
export type PracticeSignupReview = {
  id: Identifier;
  normalized_email: string;
  submitted_email: string;
  reason: "ambiguous_identity" | "previously_removed";
  // Set for `previously_removed` (one Contact is known) and null for
  // `ambiguous_identity`, where the point is that it cannot be chosen.
  contact_id: Identifier | null;
  waitlist_entry_id: Identifier | null;
  created_at: string;
  resolved_at: string | null;
  resolution: string | null;
};
