--
-- Grants
-- This file declares all grants and default privileges for the public schema.
--

-- Schema usage
grant usage on schema public to postgres;
grant usage on schema public to anon;
grant usage on schema public to authenticated;
grant usage on schema public to service_role;

-- Function grants
grant all on function public.cleanup_note_attachments() to anon;
grant all on function public.cleanup_note_attachments() to authenticated;
grant all on function public.cleanup_note_attachments() to service_role;

grant all on function public.get_avatar_for_email(text) to anon;
grant all on function public.get_avatar_for_email(text) to authenticated;
grant all on function public.get_avatar_for_email(text) to service_role;

grant all on function public.get_domain_favicon(text) to anon;
grant all on function public.get_domain_favicon(text) to authenticated;
grant all on function public.get_domain_favicon(text) to service_role;

grant all on function public.get_note_attachments_function_url() to anon;
grant all on function public.get_note_attachments_function_url() to authenticated;
grant all on function public.get_note_attachments_function_url() to service_role;

-- The whole posture, stated rather than inherited. Production held only
-- {postgres=X/postgres} because ALTER DEFAULT PRIVILEGES decides what a new
-- function starts with and that depends on which role created it, so the
-- users Edge Function's recovery branch got 42501 (20261010210000 fixed it).
-- Revoke from public FIRST, then grant: a GRANT materialises the ACL and
-- keeps the implicit PUBLIC grant rather than replacing it.
revoke all on function public.get_user_id_by_email(text) from public;
revoke all on function public.get_user_id_by_email(text) from anon;
revoke all on function public.get_user_id_by_email(text) from authenticated;
grant execute on function public.get_user_id_by_email(text) to service_role;

grant all on function public.handle_company_saved() to anon;
grant all on function public.handle_company_saved() to authenticated;
grant all on function public.handle_company_saved() to service_role;

grant all on function public.handle_deal_saved() to anon;
grant all on function public.handle_deal_saved() to authenticated;
grant all on function public.handle_deal_saved() to service_role;

grant all on function public.handle_deal_won() to anon;
grant all on function public.handle_deal_won() to authenticated;
grant all on function public.handle_deal_won() to service_role;

grant all on function public.handle_contact_note_created_or_updated() to anon;
grant all on function public.handle_contact_note_created_or_updated() to authenticated;
grant all on function public.handle_contact_note_created_or_updated() to service_role;

grant all on function public.handle_contact_saved() to anon;
grant all on function public.handle_contact_saved() to authenticated;
grant all on function public.handle_contact_saved() to service_role;

grant all on function public.handle_new_user() to anon;
grant all on function public.handle_new_user() to authenticated;
grant all on function public.handle_new_user() to service_role;

grant all on function public.handle_update_user() to anon;
grant all on function public.handle_update_user() to authenticated;
grant all on function public.handle_update_user() to service_role;

grant all on function public.is_admin() to anon;
grant all on function public.is_admin() to authenticated;
grant all on function public.is_admin() to service_role;

grant all on function public.lowercase_email_jsonb() to anon;
grant all on function public.lowercase_email_jsonb() to authenticated;
grant all on function public.lowercase_email_jsonb() to service_role;

-- Contact identity safety rails, 20260918330000: callable by nobody but
-- the owner. This function repoints only tasks, contact_notes and deals
-- and then deletes the losing Contact, so calling it destroys client
-- sessions, Stripe identities, sales calls and waitlist entries through
-- the foreign keys. PUBLIC is revoked explicitly because a function with
-- no ACL defaults to EXECUTE for PUBLIC — revoking anon and authenticated
-- alone would change nothing. Every real merge to date was a deliberate
-- SQL migration run as the owner, which is the access this leaves.
revoke all on function public.merge_contacts(bigint, bigint) from public;
revoke all on function public.merge_contacts(bigint, bigint) from anon;
revoke all on function public.merge_contacts(bigint, bigint) from authenticated;
revoke all on function public.merge_contacts(bigint, bigint) from service_role;

-- The testimonial sequence is the scheduler's, not a browser's. A SECURITY
-- DEFINER function is created with EXECUTE to PUBLIC, which would let anon
-- drive the reconciler through PostgREST; both sibling reconcilers are
-- locked to postgres, and these match them. service_role keeps EXECUTE on
-- the reconciler only — it is the server-side key, never shipped to a
-- browser. testimonial_person() is locked down because it returns a
-- client's NAME and is only called from inside the two functions above.
revoke all on function public.reconcile_testimonial_tasks() from public;
revoke all on function public.reconcile_testimonial_tasks() from anon;
revoke all on function public.reconcile_testimonial_tasks() from authenticated;
grant execute on function public.reconcile_testimonial_tasks() to service_role;
-- testimonial_person() stays callable by the signed-in owner and the
-- server key, and is revoked from anon. It is NOT locked to postgres: the
-- offboarding trigger is a plain trigger function, so it runs as whoever
-- made the UPDATE, and locking this away made "Start offboarding" fail
-- outright with "permission denied for function testimonial_person" for
-- every real user. The function only formats a name out of contacts and
-- deals, both of which an authenticated owner can already read, so this
-- grants nothing they did not have — while anon still gets nothing.
revoke all on function public.testimonial_person(bigint) from public;
revoke all on function public.testimonial_person(bigint) from anon;
grant execute on function public.testimonial_person(bigint) to authenticated;
grant execute on function public.testimonial_person(bigint) to service_role;
revoke all on function public.testimonial_sequence_enrollments() from public;
revoke all on function public.testimonial_sequence_enrollments() from anon;
revoke all on function public.testimonial_sequence_enrollments() from authenticated;
grant execute on function public.testimonial_sequence_enrollments() to service_role;
revoke all on function public.handle_enrollment_testimonial_start() from public;
revoke all on function public.handle_enrollment_testimonial_start() from anon;
revoke all on function public.handle_enrollment_testimonial_start() from authenticated;
revoke all on function public.handle_testimonial_received() from public;
revoke all on function public.handle_testimonial_received() from anon;
revoke all on function public.handle_testimonial_received() from authenticated;

grant all on function public.set_sales_id_default() to anon;
grant all on function public.set_sales_id_default() to authenticated;
grant all on function public.set_sales_id_default() to service_role;

-- Application Intake Atomicity + Idempotency slice: reachable ONLY via
-- service_role, tighter than every other callable function above
-- (merge_contacts included) — this is the transactional primitive behind
-- the existing public /apply intake, not a new public capability. The
-- Edge Function (public_application/index.ts, already service_role-only)
-- remains the sole public entry point; anon/authenticated get nothing new.
revoke all on function public.submit_public_application(bigint, bigint, text, text, text, text, jsonb) from public;
revoke all on function public.submit_public_application(bigint, bigint, text, text, text, text, jsonb) from anon;
revoke all on function public.submit_public_application(bigint, bigint, text, text, text, text, jsonb) from authenticated;
grant all on function public.submit_public_application(bigint, bigint, text, text, text, text, jsonb) to service_role;

-- The signed-in counterpart: creating an Application by hand, together
-- with the Application Received Opportunity the review workflow cannot
-- work without, in one transaction. SECURITY INVOKER, and authenticated
-- already holds insert on deals and applications below — so this adds no
-- capability, only atomicity. anon is excluded on purpose: this is a CRM
-- action, never a public one. (20260920120000 narrowed the default
-- privileges for new functions, so the grant has to be explicit.)
revoke all on function public.create_manual_application(bigint, bigint, bigint) from public;
revoke all on function public.create_manual_application(bigint, bigint, bigint) from anon;
grant execute on function public.create_manual_application(bigint, bigint, bigint) to authenticated;
grant execute on function public.create_manual_application(bigint, bigint, bigint) to service_role;

-- Bringing an imported Application into current operations. Leif does this
-- signed in as `authenticated`; anon never (20260930120000).
revoke all on function public.adopt_imported_application(bigint) from public;
revoke all on function public.adopt_imported_application(bigint) from anon;
grant execute on function public.adopt_imported_application(bigint) to authenticated;
grant execute on function public.adopt_imported_application(bigint) to service_role;

-- Table grants
grant all on table public.companies to anon;
grant all on table public.companies to authenticated;
grant all on table public.companies to service_role;
-- Narrowed for anon: same rationale as contacts below -- see
-- 20260911120000_remaining_anon_grant_drift.sql.
revoke select, insert, update, delete on table public.companies from anon;

grant all on table public.contacts to anon;
grant all on table public.contacts to authenticated;
grant all on table public.contacts to service_role;
-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- (05_policies.sql), and nothing in the app touches contacts through the
-- anon role (public_application uses service_role) -- see
-- 20260902020000_contacts_deals_tasks_anon_grant_drift.sql for why this
-- exists as an explicit revoke rather than simply not granting "all".
revoke select, insert, update, delete on table public.contacts from anon;
-- Contact identity safety rails, 20260918330000: authenticated keeps read,
-- insert and update, and loses DELETE. Deleting a Contact cascades into
-- client_sessions, contact_notes, contact_stripe_customers, deals,
-- sales_calls, tasks and waitlist_entries. service_role keeps it: that is
-- the role the recovery and import tooling runs as.
revoke delete on table public.contacts from authenticated;

grant all on table public.contact_notes to anon;
grant all on table public.contact_notes to authenticated;
grant all on table public.contact_notes to service_role;
-- Narrowed for anon: same rationale as contacts above.
revoke select, insert, update, delete on table public.contact_notes from anon;

grant all on table public.deals to anon;
grant all on table public.deals to authenticated;
grant all on table public.deals to service_role;
-- Narrowed for anon: same rationale as contacts above.
revoke select, insert, update, delete on table public.deals from anon;

grant all on table public.deal_notes to anon;
grant all on table public.deal_notes to authenticated;
grant all on table public.deal_notes to service_role;
-- Narrowed for anon: same rationale as contacts above.
revoke select, insert, update, delete on table public.deal_notes from anon;

grant all on table public.application_notes to anon;
grant all on table public.application_notes to authenticated;
grant all on table public.application_notes to service_role;
-- Private to Leif. The grant above matches its siblings; this is the line
-- that matters.
revoke select, insert, update, delete on table public.application_notes from anon;

grant all on table public.sales to anon;
grant all on table public.sales to authenticated;
grant all on table public.sales to service_role;
-- Narrowed for anon: same rationale as contacts above.
revoke select, insert, update, delete on table public.sales from anon;

grant all on table public.tags to anon;
grant all on table public.tags to authenticated;
grant all on table public.tags to service_role;
-- Narrowed for anon: same rationale as contacts above.
revoke select, insert, update, delete on table public.tags from anon;

grant all on table public.tasks to anon;
grant all on table public.tasks to authenticated;
grant all on table public.tasks to service_role;
-- Narrowed for anon: same rationale as contacts above.
revoke select, insert, update, delete on table public.tasks from anon;

grant all on table public.configuration to anon;
grant all on table public.configuration to authenticated;
grant all on table public.configuration to service_role;
-- Narrowed for anon: same rationale as contacts above.
revoke select, insert, update, delete on table public.configuration from anon;
-- Narrowed for authenticated/service_role: configuration is a structural
-- singleton meant to be updated in place, never deleted -- its own creating
-- migration (20260211194545_app_configuration.sql) only ever granted
-- select/insert/update to these roles, and there is no DELETE RLS policy
-- for anyone. See 20260911140000_configuration_delete_grant_drift.sql for
-- the full investigation.
revoke delete on table public.configuration from authenticated;
revoke delete on table public.configuration from service_role;

grant all on table public.favicons_excluded_domains to anon;
grant all on table public.favicons_excluded_domains to authenticated;
grant all on table public.favicons_excluded_domains to service_role;
-- Narrowed for anon: same rationale as contacts above.
revoke select, insert, update, delete on table public.favicons_excluded_domains from anon;

grant all on table public.offers to anon;
grant all on table public.offers to authenticated;
grant all on table public.offers to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.offers from anon;

grant all on table public.offer_payment_options to anon;
grant all on table public.offer_payment_options to authenticated;
grant all on table public.offer_payment_options to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.offer_payment_options from anon;
-- Closed to the browser: every change goes through set_offer_payment_option,
-- which refuses to rewrite an option somebody already chose.
revoke insert, update, delete on table public.offer_payment_options from authenticated;
revoke all on function public.set_offer_payment_option(bigint, text, numeric, smallint, numeric, boolean, text, bigint, numeric) from public;
revoke all on function public.set_offer_payment_option(bigint, text, numeric, smallint, numeric, boolean, text, bigint, numeric) from anon;
grant execute on function public.set_offer_payment_option(bigint, text, numeric, smallint, numeric, boolean, text, bigint, numeric) to authenticated;
grant execute on function public.set_offer_payment_option(bigint, text, numeric, smallint, numeric, boolean, text, bigint, numeric) to service_role;

-- Deposits slice. The balance planner and the allocation it uses are
-- INTERNAL: a browser must not be able to decide what a client owes or when.
-- The Stripe webhook and the hourly reconciler reach them as the service;
-- plan_balance_schedule() reaches allocate_balance_cents() as the owner.
-- reconcile_payment_health_tasks() is the only one the service calls
-- directly, because a failed off-session charge has to become a Task.
revoke all on function public.allocate_balance_cents(bigint, int) from public, anon, authenticated;
grant execute on function public.allocate_balance_cents(bigint, int) to service_role;
revoke all on function public.plan_balance_schedule(bigint) from public, anon, authenticated;
grant execute on function public.plan_balance_schedule(bigint) to service_role;
revoke all on function public.reconcile_payment_health_tasks(bigint) from public, anon, authenticated;
grant execute on function public.reconcile_payment_health_tasks(bigint) to service_role;
-- flag_balance_schedule_frozen() raises the review a person must close;
-- deals_awaiting_balance_schedule() lists what the hourly sweep retries.
-- Both are the service's, never a browser's.
revoke all on function public.payment_health_task_reason(text) from public, anon, authenticated;
grant execute on function public.payment_health_task_reason(text) to service_role;
revoke all on function public.flag_balance_schedule_frozen(bigint) from public, anon, authenticated;
grant execute on function public.flag_balance_schedule_frozen(bigint) to service_role;
revoke all on function public.deals_awaiting_balance_schedule() from public, anon, authenticated;
grant execute on function public.deals_awaiting_balance_schedule() to service_role;
revoke all on function public.set_offer_payment_option_active(bigint, boolean) from public;
revoke all on function public.set_offer_payment_option_active(bigint, boolean) from anon;
grant execute on function public.set_offer_payment_option_active(bigint, boolean) to authenticated;
grant execute on function public.set_offer_payment_option_active(bigint, boolean) to service_role;

grant all on table public.cohorts to anon;
grant all on table public.cohorts to authenticated;
grant all on table public.cohorts to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.cohorts from anon;

grant all on table public.applications to anon;
grant all on table public.applications to authenticated;
grant all on table public.applications to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.applications from anon;

grant all on table public.enrollments to anon;
grant all on table public.enrollments to authenticated;
grant all on table public.enrollments to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.enrollments from anon;

grant all on table public.onboarding_requirement_templates to anon;
grant all on table public.onboarding_requirement_templates to authenticated;
grant all on table public.onboarding_requirement_templates to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.onboarding_requirement_templates from anon;

grant all on table public.deal_payment_schedule_items to authenticated;
grant all on table public.deal_payment_schedule_items to service_role;
grant all on table public.enrollment_onboarding_items to anon;
grant all on table public.enrollment_onboarding_items to authenticated;
grant all on table public.enrollment_onboarding_items to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.enrollment_onboarding_items from anon;

grant all on table public.offboarding_requirement_templates to anon;
grant all on table public.offboarding_requirement_templates to authenticated;
grant all on table public.offboarding_requirement_templates to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.offboarding_requirement_templates from anon;


grant all on table public.enrollment_offboarding_items to anon;
grant all on table public.enrollment_offboarding_items to authenticated;
grant all on table public.enrollment_offboarding_items to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.enrollment_offboarding_items from anon;

grant all on table public.enrollment_status_events to anon;
grant all on table public.enrollment_status_events to authenticated;
grant all on table public.enrollment_status_events to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.enrollment_status_events from anon;

grant all on table public.scholarship_slots to anon;
grant all on table public.scholarship_slots to authenticated;
grant all on table public.scholarship_slots to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.scholarship_slots from anon;

grant all on table public.scholarship_slot_events to anon;
grant all on table public.scholarship_slot_events to authenticated;
grant all on table public.scholarship_slot_events to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.scholarship_slot_events from anon;

grant all on table public.waitlist_entries to anon;
grant all on table public.waitlist_entries to authenticated;
grant all on table public.waitlist_entries to service_role;
grant all on table public.waitlist_invitation_batches to authenticated;
grant all on table public.waitlist_invitation_batches to service_role;
grant all on table public.waitlist_invitations to authenticated;
grant all on table public.waitlist_invitations to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.waitlist_entries from anon;
revoke select, insert, update, delete on table public.waitlist_invitation_batches from anon;
revoke select, insert, update, delete on table public.waitlist_invitations from anon;

grant all on table public.sales_calls to anon;
grant all on table public.sales_calls to authenticated;
grant all on table public.sales_calls to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.sales_calls from anon;

grant all on table public.sales_call_events to anon;
grant all on table public.sales_call_events to authenticated;
grant all on table public.sales_call_events to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.sales_call_events from anon;

grant all on table public.client_sessions to anon;
grant all on table public.client_sessions to authenticated;
grant all on table public.client_sessions to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.client_sessions from anon;

grant all on table public.client_session_events to anon;
grant all on table public.client_session_events to authenticated;
grant all on table public.client_session_events to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.client_session_events from anon;

grant all on table public.expected_session_windows to anon;
grant all on table public.expected_session_windows to authenticated;
grant all on table public.expected_session_windows to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.expected_session_windows from anon;

grant all on table public.enrollment_expected_sessions to anon;
grant all on table public.enrollment_expected_sessions to authenticated;
grant all on table public.enrollment_expected_sessions to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.enrollment_expected_sessions from anon;

grant all on table public.client_session_cadence_issues to anon;
grant all on table public.client_session_cadence_issues to authenticated;
grant all on table public.client_session_cadence_issues to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.client_session_cadence_issues from anon;

grant all on table public.client_session_cadence_issue_events to anon;
grant all on table public.client_session_cadence_issue_events to authenticated;
grant all on table public.client_session_cadence_issue_events to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.client_session_cadence_issue_events from anon;

grant all on table public.deal_stage_events to anon;
grant all on table public.deal_stage_events to authenticated;
grant all on table public.deal_stage_events to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.deal_stage_events from anon;

-- View grants
grant all on table public.activity_log to anon;
grant all on table public.activity_log to authenticated;
grant all on table public.activity_log to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.activity_log from anon;

grant all on table public.companies_summary to anon;
grant all on table public.companies_summary to authenticated;
grant all on table public.companies_summary to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.companies_summary from anon;

grant all on table public.contacts_summary to anon;
grant all on table public.contacts_summary to authenticated;
grant all on table public.contacts_summary to service_role;

-- Narrowed for anon: RLS already restricts all access to `authenticated`
-- only (see 05_policies.sql) and nothing in the app -- including every
-- public Edge Function -- reads or writes this table through the anon
-- role, only through service_role. See 20260913230000_anon_table_grant_hardening.sql.
revoke select, insert, update, delete on table public.contacts_summary from anon;

grant all on table public.init_state to anon;
grant all on table public.init_state to authenticated;
grant all on table public.init_state to service_role;

-- init_state is security_invoker = off (see 03_views.sql), so unlike
-- every other view/table above it does NOT inherit anon's RLS block --
-- SELECT is a genuine, load-bearing anon dependency: the pre-login "is
-- this CRM initialized yet" check the app performs before any user
-- exists to log in. Kept deliberately. insert/update/delete are narrowed
-- for completeness -- structurally inert on this count() aggregate view
-- regardless, but removed rather than left as unused surface. See 20260913230000_anon_table_grant_hardening.sql.
revoke insert, update, delete on table public.init_state from anon;

-- Sequence grants
grant all on sequence public.companies_id_seq to anon;
grant all on sequence public.companies_id_seq to authenticated;
grant all on sequence public.companies_id_seq to service_role;

grant all on sequence public."contactNotes_id_seq" to anon;
grant all on sequence public."contactNotes_id_seq" to authenticated;
grant all on sequence public."contactNotes_id_seq" to service_role;

grant all on sequence public.contacts_id_seq to anon;
grant all on sequence public.contacts_id_seq to authenticated;
grant all on sequence public.contacts_id_seq to service_role;

grant all on sequence public."dealNotes_id_seq" to anon;
grant all on sequence public."dealNotes_id_seq" to authenticated;
grant all on sequence public."dealNotes_id_seq" to service_role;

grant all on sequence public.deals_id_seq to anon;
grant all on sequence public.deals_id_seq to authenticated;
grant all on sequence public.deals_id_seq to service_role;

grant all on sequence public.favicons_excluded_domains_id_seq to anon;
grant all on sequence public.favicons_excluded_domains_id_seq to authenticated;
grant all on sequence public.favicons_excluded_domains_id_seq to service_role;

grant all on sequence public.sales_id_seq to anon;
grant all on sequence public.sales_id_seq to authenticated;
grant all on sequence public.sales_id_seq to service_role;

grant all on sequence public.tags_id_seq to anon;
grant all on sequence public.tags_id_seq to authenticated;
grant all on sequence public.tags_id_seq to service_role;

grant all on sequence public.tasks_id_seq to anon;
grant all on sequence public.tasks_id_seq to authenticated;
grant all on sequence public.tasks_id_seq to service_role;

grant all on sequence public.offers_id_seq to anon;
grant all on sequence public.offers_id_seq to authenticated;
grant all on sequence public.offers_id_seq to service_role;

grant all on sequence public.offer_payment_options_id_seq to anon;
grant all on sequence public.offer_payment_options_id_seq to authenticated;
grant all on sequence public.offer_payment_options_id_seq to service_role;

grant all on sequence public.cohorts_id_seq to anon;
grant all on sequence public.cohorts_id_seq to authenticated;
grant all on sequence public.cohorts_id_seq to service_role;

grant all on sequence public.applications_id_seq to anon;
grant all on sequence public.applications_id_seq to authenticated;
grant all on sequence public.applications_id_seq to service_role;

grant all on sequence public.enrollments_id_seq to anon;
grant all on sequence public.enrollments_id_seq to authenticated;
grant all on sequence public.enrollments_id_seq to service_role;

grant all on sequence public.onboarding_requirement_templates_id_seq to anon;
grant all on sequence public.onboarding_requirement_templates_id_seq to authenticated;
grant all on sequence public.onboarding_requirement_templates_id_seq to service_role;

grant all on sequence public.enrollment_onboarding_items_id_seq to anon;
grant all on sequence public.enrollment_onboarding_items_id_seq to authenticated;
grant all on sequence public.enrollment_onboarding_items_id_seq to service_role;

grant all on sequence public.offboarding_requirement_templates_id_seq to anon;
grant all on sequence public.offboarding_requirement_templates_id_seq to authenticated;
grant all on sequence public.offboarding_requirement_templates_id_seq to service_role;

grant all on sequence public.enrollment_offboarding_items_id_seq to anon;
grant all on sequence public.enrollment_offboarding_items_id_seq to authenticated;
grant all on sequence public.enrollment_offboarding_items_id_seq to service_role;

grant all on sequence public.enrollment_status_events_id_seq to anon;
grant all on sequence public.enrollment_status_events_id_seq to authenticated;
grant all on sequence public.enrollment_status_events_id_seq to service_role;

grant all on sequence public.scholarship_slot_events_id_seq to anon;
grant all on sequence public.scholarship_slot_events_id_seq to authenticated;
grant all on sequence public.scholarship_slot_events_id_seq to service_role;

grant all on sequence public.scholarship_slots_id_seq to anon;
grant all on sequence public.scholarship_slots_id_seq to authenticated;
grant all on sequence public.scholarship_slots_id_seq to service_role;

grant all on sequence public.waitlist_entries_id_seq to anon;
grant all on sequence public.waitlist_entries_id_seq to authenticated;
grant all on sequence public.waitlist_entries_id_seq to service_role;

grant all on sequence public.sales_calls_id_seq to anon;
grant all on sequence public.sales_calls_id_seq to authenticated;
grant all on sequence public.sales_calls_id_seq to service_role;

grant all on sequence public.sales_call_events_id_seq to anon;
grant all on sequence public.sales_call_events_id_seq to authenticated;
grant all on sequence public.sales_call_events_id_seq to service_role;

grant all on sequence public.client_sessions_id_seq to anon;
grant all on sequence public.client_sessions_id_seq to authenticated;
grant all on sequence public.client_sessions_id_seq to service_role;

grant all on sequence public.client_session_events_id_seq to anon;
grant all on sequence public.client_session_events_id_seq to authenticated;
grant all on sequence public.client_session_events_id_seq to service_role;

grant all on sequence public.expected_session_windows_id_seq to anon;
grant all on sequence public.expected_session_windows_id_seq to authenticated;
grant all on sequence public.expected_session_windows_id_seq to service_role;

grant all on sequence public.enrollment_expected_sessions_id_seq to anon;
grant all on sequence public.enrollment_expected_sessions_id_seq to authenticated;
grant all on sequence public.enrollment_expected_sessions_id_seq to service_role;

grant all on sequence public.client_session_cadence_issues_id_seq to anon;
grant all on sequence public.client_session_cadence_issues_id_seq to authenticated;
grant all on sequence public.client_session_cadence_issues_id_seq to service_role;

grant all on sequence public.client_session_cadence_issue_events_id_seq to anon;
grant all on sequence public.client_session_cadence_issue_events_id_seq to authenticated;
grant all on sequence public.client_session_cadence_issue_events_id_seq to service_role;

grant all on sequence public.deal_stage_events_id_seq to anon;
grant all on sequence public.deal_stage_events_id_seq to authenticated;
grant all on sequence public.deal_stage_events_id_seq to service_role;

-- Default privileges
-- Anon is deliberately absent from all three blocks below (narrowed by
-- 20260913230000_anon_table_grant_hardening.sql): this is the exact
-- mechanism that silently re-granted every table/sequence/function to
-- anon by default the moment it was created, which is why so many tables
-- ended up with an unrevoked "grant all ... to anon" in the first place
-- (and why submit_public_application() needed its own explicit revoke —
-- see that function's own grant block above — despite never having been
-- explicitly granted to anon anywhere). A future table/function that
-- genuinely needs anon access still can — just explicitly, in its own
-- migration, the same way every other deliberate anon grant in this file
-- already is.
-- Sequences and functions are narrowed to owner-only
-- (20260920120000_security_posture_covers_sequences_and_functions.sql), the
-- other half of the hardening MAIN carried without the repository knowing.
-- A rebuilt database was handing clients UPDATE on 23 sequences and EXECUTE
-- on five privileged functions — merging contacts, writing external
-- identity, and the three reconcilers — none of which a browser may call on
-- MAIN. Anything a client genuinely needs is granted explicitly, in the
-- migration that knows why.
alter default privileges for role postgres in schema public grant all on sequences to postgres;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated, service_role;

alter default privileges for role postgres in schema public grant all on functions to postgres;
alter default privileges for role postgres in schema public
  revoke all on functions from anon, authenticated, service_role;

-- Tables are narrowed further (20260919175000_security_posture_is_deterministic.sql).
-- MAIN had this hardening applied by hand and it was never written down, so
-- replaying this chain into an empty database produced a materially more
-- permissive result than production: 23 over-grants across 12 relations,
-- including client INSERT on the outcome audit trail. A table now arrives
-- with no read or write for any client role and must be granted what it
-- needs explicitly, which is what every recent migration already does.
-- TRUNCATE/REFERENCES/TRIGGER (and MAINTAIN from PG16) are what MAIN keeps.
alter default privileges for role postgres in schema public grant all on tables to postgres;
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  grant truncate, references, trigger on tables to authenticated, service_role;

-- Historical Migration slice: historical_import_records is never meant to be
-- reached by anon/authenticated at all (RLS above already enables it with
-- zero policies, which alone denies every row to both) — these explicit
-- revokes document that intent directly rather than relying on RLS silently.
revoke select, insert, update, delete on table public.historical_import_records from anon;
revoke select, insert, update, delete on table public.historical_import_records from authenticated;

-- set_historical_migration_mode() is the one deliberately narrow entry
-- point that may set app.migration_mode for the current transaction — see
-- its own header. Same restriction pattern as the existing
-- get_user_id_by_email() precedent above: revoke the ALTER DEFAULT
-- PRIVILEGES grant this function would otherwise inherit, leave only
-- service_role able to call it.
revoke all on function public.set_historical_migration_mode(boolean) from public;
revoke all on function public.set_historical_migration_mode(boolean) from authenticated;
grant all on function public.set_historical_migration_mode(boolean) to service_role;

-- =====================================================================
-- Declarative-schema reconciliation, 2026-09-18
-- =====================================================================
-- Grants for the tables migrations added. Each posture below is what MAIN
-- actually has and was verified against it, not a default copied from a
-- neighbouring table — the two grant-drift incidents this repo already
-- fixed (20260902020000, 20260911120000) both started as a blanket
-- "grant all" that nobody meant.

-- Acuity appointment-type map: ordinary authenticated CRUD.
grant all on table public.acuity_appointment_type_map to authenticated;
grant all on table public.acuity_appointment_type_map to service_role;
revoke select, insert, update, delete on table public.acuity_appointment_type_map from anon;

-- Stripe identity and plan history: readable and writable by the app, and
-- never deletable — a Stripe identity or plan object is history.
grant select, insert, update on table public.contact_stripe_customers to authenticated;
grant select, insert, update on table public.contact_stripe_customers to service_role;
revoke select, insert, update, delete on table public.contact_stripe_customers from anon;

grant select, insert, update on table public.deal_stripe_plan_objects to authenticated;
grant select, insert, update on table public.deal_stripe_plan_objects to service_role;
revoke select, insert, update, delete on table public.deal_stripe_plan_objects from anon;

-- Outcome history is append-only and written by a trigger, so nobody the
-- browser can become needs any privilege on it at all.
revoke select, insert, update, delete on table public.deal_outcome_events from anon;
revoke select, insert, update, delete on table public.deal_outcome_events from authenticated;
revoke select, insert, update, delete on table public.deal_outcome_events from service_role;

-- Historical Application source snapshots hold real applicant PII. RLS is
-- enabled with ZERO policies (05_policies.sql declares no policy for it)
-- and every grant is revoked, including service_role — which bypasses RLS
-- and would therefore undo the lock. Owner only.
revoke all on table public.historical_application_source_snapshots from public;
revoke all on table public.historical_application_source_snapshots from anon;
revoke all on table public.historical_application_source_snapshots from authenticated;
revoke all on table public.historical_application_source_snapshots from service_role;

grant select on public.enrollments_missing_onboarding to authenticated;

grant select on public.application_responses to authenticated;
revoke all on public.application_responses from anon;
grant select on public.application_form_versions to authenticated;
grant select on public.application_form_questions to authenticated;
revoke all on public.application_form_versions from anon;
revoke all on public.application_form_questions from anon;

grant select on public.applications_awaiting_review to authenticated;

grant select on public.contact_external_identities to authenticated;
revoke all on public.contact_external_identities from anon;
grant select on public.contact_merges to authenticated;
revoke all on public.contact_merges from anon;
grant select on public.contact_email_addresses to authenticated;

-- The canonical sale actions. The two WRAPPERS are granted to the signed-in
-- CRM user; the primitive and the enrollment helper are reachable by nobody
-- — they are called by being the owner, which is exactly what
-- handle_deal_saved()'s Won guard checks. anon gets nothing: accepting a
-- sale is never a public capability.
revoke all on function public.accept_sale(bigint) from public;
revoke all on function public.accept_sale(bigint) from anon;
revoke all on function public.accept_sale(bigint) from authenticated;
revoke all on function public.accept_sale(bigint) from service_role;
revoke all on function public.ensure_sale_enrollment(bigint) from public;
revoke all on function public.ensure_sale_enrollment(bigint) from anon;
revoke all on function public.ensure_sale_enrollment(bigint) from authenticated;
revoke all on function public.ensure_sale_enrollment(bigint) from service_role;

revoke all on function public.complete_attended_sales_call(bigint, text, text, date, text) from public;
revoke all on function public.complete_attended_sales_call(bigint, text, text, date, text) from anon;
grant execute on function public.complete_attended_sales_call(bigint, text, text, date, text) to authenticated;
grant execute on function public.complete_attended_sales_call(bigint, text, text, date, text) to service_role;

-- Sales Call Workflow Part 2: the correction command sits beside the
-- completion command and holds exactly the same posture -- the owner's
-- browser and the service role, nobody else.
revoke all on function public.correct_completed_sales_call(bigint, text, text, text, date, text, text) from public;
revoke all on function public.correct_completed_sales_call(bigint, text, text, text, date, text, text) from anon;
grant execute on function public.correct_completed_sales_call(bigint, text, text, text, date, text, text) to authenticated;
grant execute on function public.correct_completed_sales_call(bigint, text, text, text, date, text, text) to service_role;

-- Internal. reconcile_decision_follow_up_task() is reached from the
-- correction command and from the trigger below it; PostgreSQL does not
-- check EXECUTE on a trigger function when a trigger fires it, so neither
-- of these needs to be reachable by any role.
revoke all on function public.reconcile_decision_follow_up_task(bigint) from public, anon, authenticated, service_role;
revoke all on function public.sync_decision_follow_up_task() from public, anon, authenticated, service_role;

revoke all on function public.record_prospect_accepted(bigint) from public;
revoke all on function public.record_prospect_accepted(bigint) from anon;
grant execute on function public.record_prospect_accepted(bigint) to authenticated;
grant execute on function public.record_prospect_accepted(bigint) to service_role;

-- Cross-offer client transfer (20260926010000).
grant select on public.deal_offer_events to authenticated;
grant select on public.deal_offer_events to service_role;
revoke insert, update, delete on public.deal_offer_events from authenticated;
revoke insert, update, delete on public.deal_offer_events from anon;
grant usage, select on sequence public.deal_offer_events_id_seq to service_role;

-- The one authority that may move an enrolled client between programmes. The
-- offer field itself is refused for anyone with an Enrollment
-- (handle_deal_saved), so this is the only route.
revoke all on function public.transfer_enrolled_opportunity_offer(bigint, bigint, text) from public;
revoke all on function public.transfer_enrolled_opportunity_offer(bigint, bigint, text) from anon;
grant execute on function public.transfer_enrolled_opportunity_offer(bigint, bigint, text) to authenticated;
grant execute on function public.transfer_enrolled_opportunity_offer(bigint, bigint, text) to service_role;

-- The repair for a projection an offer edit left behind, before the guard
-- existed. Callable by the owner, like the transfer.
revoke all on function public.reconcile_enrollment_to_current_offer(bigint, bigint, text) from public;
revoke all on function public.reconcile_enrollment_to_current_offer(bigint, bigint, text) from anon;
grant execute on function public.reconcile_enrollment_to_current_offer(bigint, bigint, text) to authenticated;
grant execute on function public.reconcile_enrollment_to_current_offer(bigint, bigint, text) to service_role;

-- Read-only, and the same question the dialog asks before offering a repair.
revoke all on function public.enrollment_onboarding_matches_offer(bigint, bigint) from public;
revoke all on function public.enrollment_onboarding_matches_offer(bigint, bigint) from anon;
grant execute on function public.enrollment_onboarding_matches_offer(bigint, bigint) to authenticated;
grant execute on function public.enrollment_onboarding_matches_offer(bigint, bigint) to service_role;

-- The shared projection both authorities run. Nobody else, not even
-- service_role: on its own it would move a checklist with neither the offer
-- change nor the decision that justifies one.
revoke all on function public.apply_enrollment_onboarding_projection(bigint, bigint, bigint) from public;
revoke all on function public.apply_enrollment_onboarding_projection(bigint, bigint, bigint) from anon;
revoke all on function public.apply_enrollment_onboarding_projection(bigint, bigint, bigint) from authenticated;
revoke all on function public.apply_enrollment_onboarding_projection(bigint, bigint, bigint) from service_role;


-- Kit integration (20260928200000).
revoke all on public.kit_integration_settings from anon, authenticated;
revoke all on public.kit_tag_mappings from anon, authenticated;
grant select, insert, update, delete on public.kit_integration_settings to service_role;
grant select, insert, update, delete on public.kit_tag_mappings to service_role;

revoke all on public.kit_sync_operations from anon;
grant select on public.kit_sync_operations to authenticated;
grant select, insert, update, delete on public.kit_sync_operations to service_role;
grant usage, select on sequence public.kit_sync_operations_id_seq to service_role;

-- The enqueue is internal. Not even service_role: on its own it would create a
-- tag operation with no application event to justify one.
revoke all on function public.enqueue_kit_application_sync(bigint, text, text) from public;
revoke all on function public.enqueue_kit_application_sync(bigint, text, text) from anon;
revoke all on function public.enqueue_kit_application_sync(bigint, text, text) from authenticated;
revoke all on function public.enqueue_kit_application_sync(bigint, text, text) from service_role;

revoke all on function public.enqueue_kit_application_receipt() from public;
revoke all on function public.enqueue_kit_application_receipt() from anon;
revoke all on function public.enqueue_kit_application_receipt() from authenticated;
revoke all on function public.enqueue_kit_application_decision() from public;
revoke all on function public.enqueue_kit_application_decision() from anon;
revoke all on function public.enqueue_kit_application_decision() from authenticated;
revoke all on function public.record_recommended_programme_change() from public;
revoke all on function public.record_recommended_programme_change() from anon;
revoke all on function public.record_recommended_programme_change() from authenticated;
revoke all on function public.enforce_bespoke_kit_separation() from public;
revoke all on function public.enforce_bespoke_kit_separation() from anon;
revoke all on function public.enforce_bespoke_kit_separation() from authenticated;
revoke all on function public.offer_accepting_cohorts(bigint) from public;
revoke all on function public.offer_accepting_cohorts(bigint) from anon;
grant execute on function public.offer_accepting_cohorts(bigint) to authenticated;
grant execute on function public.offer_accepting_cohorts(bigint) to service_role;
-- The two-argument review_application is gone: a recommendation into a group
-- programme needs a round, so the third parameter carries it (20261008140000).
revoke all on function public.review_application(bigint, text, bigint) from public;
revoke all on function public.review_application(bigint, text, bigint) from anon;
grant execute on function public.review_application(bigint, text, bigint) to authenticated;
grant execute on function public.review_application(bigint, text, bigint) to service_role;

-- Retry and the claim belong to the Edge Function, which is the only thing
-- holding the Kit credential. The browser asks it; it does not ask the
-- database.
revoke all on function public.retry_kit_application_sync(bigint) from public;
revoke all on function public.retry_kit_application_sync(bigint) from anon;
revoke all on function public.retry_kit_application_sync(bigint) from authenticated;
grant execute on function public.retry_kit_application_sync(bigint) to service_role;

revoke all on function public.claim_kit_sync_operations(integer) from public;
revoke all on function public.claim_kit_sync_operations(integer) from anon;
revoke all on function public.claim_kit_sync_operations(integer) from authenticated;
grant execute on function public.claim_kit_sync_operations(integer) to service_role;


-- Kit owner controls (20260929120000).
revoke all on public.kit_tag_mappings from anon;
grant select on public.kit_tag_mappings to authenticated;
revoke all on public.kit_integration_settings from anon;
grant select on public.kit_integration_settings to authenticated;

-- The two owner authorities: configuration, and asking for one tag on one
-- human. Both validate; the tables themselves stay closed to direct writes.
revoke all on function public.set_program_kit_tag(bigint, text, bigint, text) from public;
revoke all on function public.set_program_kit_tag(bigint, text, bigint, text) from anon;
grant execute on function public.set_program_kit_tag(bigint, text, bigint, text) to authenticated;
grant execute on function public.set_program_kit_tag(bigint, text, bigint, text) to service_role;

revoke all on function public.request_kit_manual_tag(bigint, bigint, text, bigint) from public;
revoke all on function public.request_kit_manual_tag(bigint, bigint, text, bigint) from anon;
grant execute on function public.request_kit_manual_tag(bigint, bigint, text, bigint) to authenticated;
grant execute on function public.request_kit_manual_tag(bigint, bigint, text, bigint) to service_role;

-- The insert primitives stay internal. Not even service_role: on their own
-- they would create a tag operation with nothing to justify one.
--
-- The SIGNATURE here has to be the deployed one, exactly. A revoke names one
-- overload; naming a signature that does not exist revokes nothing and leaves
-- the real function on whatever ACL it was created with. Dropping and
-- recreating this function to add a parameter already cost it its revokes
-- once (restored by 20261010160000), and a created function defaults to
-- EXECUTE TO PUBLIC. contracts/security/protectedFunctionGrants.test.ts
-- holds this to that posture by class rather than by name.
revoke all on function public.enqueue_kit_operation(bigint, bigint, text, text, bigint, text, text, bigint) from public;
revoke all on function public.enqueue_kit_operation(bigint, bigint, text, text, bigint, text, text, bigint) from anon;
revoke all on function public.enqueue_kit_operation(bigint, bigint, text, text, bigint, text, text, bigint) from authenticated;
revoke all on function public.enqueue_kit_operation(bigint, bigint, text, text, bigint, text, text, bigint) from service_role;
revoke all on function public.enqueue_kit_cohort_tag(bigint) from public;
revoke all on function public.enqueue_kit_cohort_tag(bigint) from anon;
revoke all on function public.enqueue_kit_cohort_tag(bigint) from authenticated;
revoke all on function public.enqueue_kit_cohort_tag(bigint) from service_role;


-- Kit identity persistence (20260929230000). The worker runs as service_role
-- and had no EXECUTE here, so a tag could land while the canonical
-- person-to-Kit link silently failed to record. anon and authenticated stay
-- refused: recording an external identity is the CRM's own server-side work,
-- never something a browser asks for directly.
grant execute on function public.record_external_identity(text, text, text, text, jsonb, timestamptz, text) to service_role;

-- The repair sweep. Reads evidence the CRM already holds and calls the one
-- identity authority; it never touches Kit.
revoke all on function public.reconcile_kit_identities() from public;
revoke all on function public.reconcile_kit_identities() from anon;
revoke all on function public.reconcile_kit_identities() from authenticated;
grant execute on function public.reconcile_kit_identities() to service_role;

-- Deciding provenance is the CRM''s own server-side work. A browser never
-- asks this question, and a new view holds no privileges until one is
-- granted, so anon and authenticated are simply never given any.
revoke all on public.client_session_enrollment_candidates from public;
revoke all on public.client_session_enrollment_candidates from anon;
revoke all on public.client_session_enrollment_candidates from authenticated;
grant select on public.client_session_enrollment_candidates to service_role;

-- The Sales Call reinstatement authority. SECURITY DEFINER and it WRITES, so
-- the unauthenticated surface is the one that matters: a GRANT materialises
-- the ACL and keeps the implicit PUBLIC grant rather than replacing it, which
-- is how anon came to hold EXECUTE in production (20261010200000 took it
-- away). Revoke from public FIRST, then grant — the order is the whole point.
revoke all on function public.record_sales_call_reinstated(bigint) from public;
revoke all on function public.record_sales_call_reinstated(bigint) from anon;
grant execute on function public.record_sales_call_reinstated(bigint) to authenticated;
grant execute on function public.record_sales_call_reinstated(bigint) to service_role;

-- Application Outreach: the owner reads it; lifecycle transitions belong in
-- authoritative functions, so no client write surface is granted.
grant select on table public.application_outreach_attempts to authenticated;
revoke insert, update, delete on table public.application_outreach_attempts from authenticated;
revoke all on table public.application_outreach_attempts from anon;
revoke all on table public.application_outreach_attempts from public;
grant select, insert, update, delete on table public.application_outreach_attempts to service_role;

-- Internal. reconcile_rebooked_sales_call_result() is an audited repair
-- authority for a cancel/rebook whose result landed on the wrong episode
-- (20261112140000). No API role may call it.
revoke all on function public.reconcile_rebooked_sales_call_result(bigint, bigint) from public, anon, authenticated, service_role;
-- A trigger function is never an API (20261112130000).
revoke all on function public.guard_deal_stage_against_call_result() from public, anon, authenticated, service_role;

-- A group sale always knows its round (20261123120000).
revoke all on function public.derive_group_cohort_id(bigint, bigint) from public, anon, authenticated;
-- service_role keeps EXECUTE: handle_deal_saved() runs as its CALLER, and the
-- service paths (Edge Functions, imports) win sales. A browser cannot move a
-- Deal to Won at all, and the canonical win paths run as the owner.
grant execute on function public.derive_group_cohort_id(bigint, bigint) to service_role;
-- Leif places an enrolled group client in a round from Client -> Edit.
revoke all on function public.assign_client_cohort(bigint, bigint) from public, anon;
grant execute on function public.assign_client_cohort(bigint, bigint) to authenticated;
grant execute on function public.assign_client_cohort(bigint, bigint) to service_role;
-- Client Edit's one-transaction save, and the round history it writes.
revoke all on function public.save_client_with_cohort(bigint, bigint, text, date) from public, anon;
grant execute on function public.save_client_with_cohort(bigint, bigint, text, date) to authenticated;
grant execute on function public.save_client_with_cohort(bigint, bigint, text, date) to service_role;
grant select on public.deal_cohort_events to authenticated;
grant select on public.deal_cohort_events to service_role;
revoke insert, update, delete on public.deal_cohort_events from authenticated;
revoke all on public.deal_cohort_events from anon;

-- THE PRACTICE -- public waitlist signup (20261222130000, 20261222140000).
--
-- A grant does not revoke PUBLIC: a function is created with an implicit
-- EXECUTE to PUBLIC, and the first GRANT bakes it in. Every revoke below
-- therefore names `public` explicitly and comes FIRST.
--
-- The write itself is the Edge Function's alone. A browser never calls it:
-- the signed-in CRM reaches the same decisions through
-- import_practice_waitlist_email, which is a SECURITY DEFINER wrapper, so the
-- narrow grant here is not a limit on the owner.
revoke all on function public.consume_public_form_attempt(text, integer, interval) from public, anon, authenticated;
grant execute on function public.consume_public_form_attempt(text, integer, interval) to service_role;
revoke all on function public.join_practice_waitlist(text, text) from public, anon, authenticated;
grant execute on function public.join_practice_waitlist(text, text) to service_role;
-- Leif's own import screen, and the service paths.
revoke all on function public.import_practice_waitlist_email(text) from public, anon, authenticated;
grant execute on function public.import_practice_waitlist_email(text) to authenticated, service_role;

-- Reviews are read and resolved from the CRM. The rate-limit counter is read
-- by nobody: no grant, and anon reaches neither table.
grant select, insert, update on public.practice_waitlist_signup_reviews to authenticated;
grant usage, select on sequence public.practice_waitlist_signup_reviews_id_seq to authenticated;
revoke all on table public.practice_waitlist_signup_reviews from anon;
revoke all on table public.public_form_rate_limits from anon, authenticated;
