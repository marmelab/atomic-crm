-- Joining The Practice waitlist, as one transaction and one decision.
--
-- The Practice collects founding members from a public page. A public page
-- cannot be trusted and has no CRM account, so this follows the only
-- sanctioned public write shape this project has: an Edge Function with
-- `verify_jwt = false` doing pre-write validation in TypeScript, then ONE
-- transactional RPC here doing the multi-table write — exactly
-- `submit_public_application()`'s shape, narrowed to one offering.
--
-- `anon` holds no table grants and every policy is `to authenticated`
-- (§8b-signup), and nothing here changes that. Auth signup stays disabled.
-- The browser reaches one function with one argument shape and can do
-- nothing else.
--
-- WHAT IT MAY CREATE: at most one Contact and at most one waitlist place.
-- Never an application, Opportunity, sales call, enrollment or onboarding
-- task. The assertions at the bottom hold that.
--
-- THE FIVE ANSWERS, and why the browser never learns which it got.
-- A form that says "you are already on the list" is an email-enumeration
-- oracle: anybody could test an address and be told whether Leif knows it.
-- So every LEGITIMATE outcome returns the same reply ("Thanks for your
-- interest in The Practice!"), which is true in all of them — it thanks
-- somebody for their interest and claims nothing about what was recorded.
-- Only a genuine technical failure reads differently, because telling
-- somebody their address was received when the write failed would be the
-- one lie that costs them a place.
--
--   joined             a new place was recorded
--   already-waiting    they are already on it; nothing written
--   already-converted  they already joined The Practice; nothing written
--   previously-removed Leif removed them before. NOT silently re-added —
--                      recorded for his review, because a removal was a
--                      decision and a form submission does not overturn it.
--   ambiguous          more than one Contact owns this address. Nothing
--                      written, recorded for his review: guessing which
--                      person this is would be exactly the ambiguity the
--                      CRM escalates rather than resolves.
--   do-not-engage      respected in silence. Nothing written, nothing
--                      recorded, no review raised.
--
-- Kit is deliberately untouched: no event, no outbox row, no tag. The
-- Practice has no kit_tag_mappings row, so it is simply not Kit-managed,
-- and nothing is guessed on its behalf. Recorded as a later requirement.

begin;

-- ---------------------------------------------------------------------
-- 0. How a place says it arrived
-- ---------------------------------------------------------------------
-- `waitlist_entries.source` has never had a value for "they filled in a
-- form on the website", because until now no form could reach a waitlist:
-- every place was added by hand or carried in by an import. Without this
-- the signup below inserts `public_form` into a CHECK that refuses it and
-- EVERY public submission fails.
--
-- Found by replaying this chain into an empty database, not by reading
-- it. The function's own assertions were right there and still passed the
-- value straight through — the constraint is a different file, and the
-- gap between them is exactly what a real execution shows and a static
-- read does not. Same class as the `scheduled_on` NOT NULL that once
-- broke every Sales Call INSERT for three days.
--
-- `public_form` is the term `applications.source` already uses for the
-- same idea, so the two tables answer "where did this come from?" in one
-- vocabulary.
alter table public.waitlist_entries
  drop constraint if exists waitlist_entries_source_check;

alter table public.waitlist_entries
  add constraint waitlist_entries_source_check
  check (source in ('instagram', 'referral', 'podcast', 'workshop',
                    'substack', 'google', 'other', 'manual', 'public_form'));

-- ---------------------------------------------------------------------
-- 1. Where a signup goes that Leif has to look at
-- ---------------------------------------------------------------------
-- Two outcomes are neither a success nor a failure: an address more than
-- one Contact owns, and an address Leif previously removed. Both must be
-- visible to him and neither may act on its own.
--
-- A dedicated table rather than a Task: the task vocabulary is a CHECK
-- constraint over types that each have a destination and a closing
-- condition, and a signup review has neither yet. This keeps the new
-- concept contained instead of widening a constraint the whole CRM reads.
create table if not exists public.practice_waitlist_signup_reviews (
    id bigint generated always as identity primary key,
    -- The address as the CRM considers it canonical, so a later Contact
    -- edit cannot make an old review unmatchable.
    normalized_email text not null,
    -- What the submitter typed, kept because it is evidence of what
    -- happened and the normalized form is not.
    submitted_email text not null,
    reason text not null,
    -- Set for 'previously_removed' (the one Contact involved) and null for
    -- 'ambiguous_identity' (the point is that it cannot be chosen).
    contact_id bigint references public.contacts(id)
        on update cascade on delete set null,
    waitlist_entry_id bigint references public.waitlist_entries(id)
        on update cascade on delete set null,
    created_at timestamptz not null default now(),
    resolved_at timestamptz,
    resolution text,
    constraint practice_waitlist_signup_reviews_reason_check
        check (reason in ('ambiguous_identity', 'previously_removed')),
    constraint practice_waitlist_signup_reviews_resolution_agreement_check
        check ((resolved_at is null) = (resolution is null))
);

-- One open review per address per reason. A person refreshing the form ten
-- times must not give Leif ten identical questions; the eleventh after he
-- resolves one legitimately raises it again.
create unique index if not exists practice_waitlist_signup_reviews_open_idx
    on public.practice_waitlist_signup_reviews (normalized_email, reason)
    where resolved_at is null;

create index if not exists practice_waitlist_signup_reviews_contact_idx
    on public.practice_waitlist_signup_reviews (contact_id);

comment on table public.practice_waitlist_signup_reviews is
  'Public Practice signups that must not act on their own: an address owned by more than one Contact, and an address previously removed from the waitlist. Neither is an error and neither is silently applied.';

-- ---------------------------------------------------------------------
-- 2. Rate limiting, in the database, with no new service
-- ---------------------------------------------------------------------
-- Public application intake has never had a rate limiter (honeypot plus
-- platform protections only, accepted at solo scale). A second public
-- endpoint is a good moment to stop widening that, and a counter in
-- Postgres needs nothing bought.
--
-- The bucket is opaque here on purpose: the caller passes a salted hash of
-- the client address, so this table holds no IP and cannot be read back
-- into one.
create table if not exists public.public_form_rate_limits (
    bucket text not null,
    window_started_at timestamptz not null,
    attempts integer not null default 0,
    primary key (bucket, window_started_at)
);

create index if not exists public_form_rate_limits_window_idx
    on public.public_form_rate_limits (window_started_at);

comment on table public.public_form_rate_limits is
  'Fixed-window attempt counter for public endpoints. `bucket` is an opaque salted hash supplied by the caller and is never a readable client identifier.';

-- Counts one attempt and says whether it is allowed. Fixed window rather
-- than sliding: a sliding window needs per-attempt rows, and this needs to
-- be cheap enough to run before every submission.
create or replace function public.consume_public_form_attempt(
    p_bucket text,
    p_limit integer default 10,
    p_window interval default interval '10 minutes'
) returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
declare
    v_window_start timestamptz;
    v_attempts integer;
begin
    if p_bucket is null or btrim(p_bucket) = '' then
        -- No bucket means the caller could not identify the client. Fail
        -- OPEN rather than refusing everybody: a missing header must not
        -- take the signup form down.
        return true;
    end if;

    v_window_start := to_timestamp(
        floor(extract(epoch from now()) / extract(epoch from p_window))
        * extract(epoch from p_window));

    insert into public.public_form_rate_limits (bucket, window_started_at, attempts)
    values (p_bucket, v_window_start, 1)
    on conflict (bucket, window_started_at)
    do update set attempts = public_form_rate_limits.attempts + 1
    returning attempts into v_attempts;

    -- Old windows are dead weight; clear them opportunistically rather
    -- than scheduling a job for one small table.
    delete from public.public_form_rate_limits
     where window_started_at < now() - (p_window * 10);

    return v_attempts <= p_limit;
end;
$$;

revoke all on function public.consume_public_form_attempt(text, integer, interval)
    from public, anon, authenticated;
grant execute on function public.consume_public_form_attempt(text, integer, interval)
    to service_role;

-- ---------------------------------------------------------------------
-- 3. The write
-- ---------------------------------------------------------------------
create or replace function public.join_practice_waitlist(
    p_email text,
    p_source text default 'manual'
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
    v_normalized   text;
    v_offer_id     bigint;
    v_contact_id   bigint;
    v_matches      bigint;
    v_eligibility  text;
    v_entry        public.waitlist_entries%rowtype;
    v_entry_id     bigint;
begin
    -- 3a. The address. Defence in depth — the Edge Function validates
    --     first, and this refuses independently so a future caller cannot
    --     skip it.
    v_normalized := public.normalize_email(p_email);
    if v_normalized is null or v_normalized !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
        return jsonb_build_object('status', 'invalid-email');
    end if;
    if length(v_normalized) > 320 then
        return jsonb_build_object('status', 'invalid-email');
    end if;

    -- 3b. The offering, resolved here and never passed in. The browser
    --     does not get to say which waitlist it is joining — that is what
    --     "narrowly scoped to Practice signup" means structurally rather
    --     than by convention.
    select id into v_offer_id
      from public.offers
     where type = 'membership' and name = 'The Practice'
     limit 1;
    if v_offer_id is null then
        -- A real technical fault: the offering is missing. The caller must
        -- tell the submitter the truth and let them retry.
        return jsonb_build_object('status', 'offer-missing');
    end if;

    -- 3c. Serialize on the ADDRESS before looking anybody up.
    --
    -- Everything below is read-then-write, and a public endpoint is
    -- exactly where that races: a double click, a retry, or two bots a
    -- millisecond apart each find no Contact and each create one. Proved
    -- against a real Postgres before this line existed — five simultaneous
    -- submissions of one address produced FIVE Contacts and five places,
    -- and the partial unique index could not help because each row had a
    -- different contact_id. Duplicate Contacts are the one thing the
    -- identity model exists to prevent, and they would also poison every
    -- later signup from that address by making it permanently 'ambiguous'.
    --
    -- A transaction-scoped advisory lock keyed on the normalized address:
    -- concurrent submissions of the SAME address queue behind each other
    -- and the later ones then correctly see 'already-waiting'; different
    -- addresses never contend. Released on commit or rollback, so a failed
    -- signup leaves nothing held.
    --
    -- Not a unique index on the address: Contacts legitimately hold
    -- several addresses in email_jsonb, and MAIN already carries
    -- same-person pairs awaiting Leif's review that such a constraint
    -- would refuse.
    perform pg_advisory_xact_lock(hashtextextended(v_normalized, 0));

    -- 3d. Identity: exact normalized email, naming exactly one Contact.
    --     Never a name, never a guess.
    select count(distinct contact_id) into v_matches
      from public.contact_email_addresses
     where normalized_email = v_normalized;

    if v_matches > 1 then
        insert into public.practice_waitlist_signup_reviews
            (normalized_email, submitted_email, reason)
        values (v_normalized, p_email, 'ambiguous_identity')
        on conflict do nothing;
        return jsonb_build_object('status', 'ambiguous');
    end if;

    if v_matches = 1 then
        select contact_id into v_contact_id
          from public.contact_email_addresses
         where normalized_email = v_normalized
         limit 1;

        select sales_eligibility into v_eligibility
          from public.contacts where id = v_contact_id;
        if v_eligibility = 'do_not_engage' then
            -- Respected in silence. Nothing written, no review raised: a
            -- review would re-ask a question Leif has already answered.
            return jsonb_build_object('status', 'do-not-engage');
        end if;
    else
        -- 3e. A genuinely new person. Email only — first_name and
        --     last_name are nullable and stay NULL, because inventing
        --     "there" from "there@example.com" would be fabricating a
        --     person's name. Leif fills it in when he learns it.
        insert into public.contacts
            (email_jsonb, phone_jsonb, tags, has_newsletter,
             first_seen, last_seen, sales_eligibility)
        values (
            jsonb_build_array(jsonb_build_object('email', v_normalized, 'type', 'Other')),
            '[]'::jsonb,
            '{}'::bigint[],
            false,
            now(),
            now(),
            'normal')
        returning id into v_contact_id;
    end if;

    -- 3f. The place itself. The partial unique index
    --     waitlist_entries_active_unique_idx is the real idempotency
    --     anchor; this reads the existing row first so each outcome can be
    --     named rather than caught as a constraint violation.
    select * into v_entry
      from public.waitlist_entries
     where contact_id = v_contact_id
       and offer_id = v_offer_id
       and cohort_id is null
     order by case status
                when 'waiting' then 0 when 'invited' then 1
                when 'converted' then 2 else 3 end,
              id desc
     limit 1;

    if found then
        if v_entry.status in ('waiting', 'invited') then
            return jsonb_build_object('status', 'already-waiting',
                                      'contact_id', v_contact_id);
        end if;
        if v_entry.status = 'converted' then
            return jsonb_build_object('status', 'already-converted',
                                      'contact_id', v_contact_id);
        end if;
        if v_entry.status = 'removed' then
            -- A removal was a decision. A form submission does not
            -- overturn it, so this is Leif's to answer.
            insert into public.practice_waitlist_signup_reviews
                (normalized_email, submitted_email, reason, contact_id, waitlist_entry_id)
            values (v_normalized, p_email, 'previously_removed', v_contact_id, v_entry.id)
            on conflict do nothing;
            return jsonb_build_object('status', 'previously-removed',
                                      'contact_id', v_contact_id);
        end if;
    end if;

    insert into public.waitlist_entries
        (contact_id, offer_id, cohort_id, status, source, joined_at)
    values (v_contact_id, v_offer_id, null, 'waiting',
            case when p_source in ('instagram','referral','podcast','workshop',
                                   'substack','google','other','manual','public_form')
                 then p_source else 'other' end,
            now())
    returning id into v_entry_id;

    return jsonb_build_object('status', 'joined',
                              'contact_id', v_contact_id,
                              'waitlist_entry_id', v_entry_id);
end;
$$;

comment on function public.join_practice_waitlist(text, text) is
  'The only public write path for The Practice waitlist. Creates at most one Contact and at most one waitlist place, never an application, Opportunity, sales call, enrollment or task. Resolves the offering itself so a caller cannot name a different waitlist. Escalates an ambiguous address and a previously removed place to practice_waitlist_signup_reviews rather than acting on either.';

-- A grant does not revoke PUBLIC: the first GRANT on a function bakes in
-- the implicit EXECUTE-to-PUBLIC it was created with, so the revoke has to
-- come first and name public explicitly.
revoke all on function public.join_practice_waitlist(text, text)
    from public, anon, authenticated;
grant execute on function public.join_practice_waitlist(text, text)
    to service_role;

-- ---------------------------------------------------------------------
-- 4. The new tables are not reachable from a browser
-- ---------------------------------------------------------------------
alter table public.practice_waitlist_signup_reviews enable row level security;
alter table public.public_form_rate_limits enable row level security;

-- Reviews are Leif's work, so the CRM reads and resolves them as itself.
-- Matching the house posture (`to authenticated`), not a new one.
drop policy if exists "practice_waitlist_signup_reviews_all" on public.practice_waitlist_signup_reviews;
create policy "practice_waitlist_signup_reviews_all"
    on public.practice_waitlist_signup_reviews
    for all to authenticated using (true) with check (true);

grant select, insert, update on public.practice_waitlist_signup_reviews to authenticated;
grant usage, select on sequence public.practice_waitlist_signup_reviews_id_seq to authenticated;

-- The rate-limit counter is nobody's business but the function's. No
-- policy and no grant: `anon` and `authenticated` cannot read or write it,
-- and the SECURITY DEFINER function does not need them to.
revoke all on table public.public_form_rate_limits from anon, authenticated;
revoke all on table public.practice_waitlist_signup_reviews from anon;

-- ---------------------------------------------------------------------
-- 5. Prove it
-- ---------------------------------------------------------------------
do $$
declare
    v_offer     bigint;
    v_count     int;
    v_result    jsonb;
    v_contacts_before int;
    v_deals_before    int;
    v_apps_before     int;
    v_tasks_before    int;
    v_enroll_before   int;
    v_calls_before    int;
begin
    select id into v_offer from public.offers
     where type = 'membership' and name = 'The Practice';
    if v_offer is null then
        raise exception 'The Practice is missing; 20261222120000 must run first';
    end if;

    -- 5a. anon can reach neither function.
    if has_function_privilege('anon', 'public.join_practice_waitlist(text, text)', 'execute') then
        raise exception 'anon can execute join_practice_waitlist';
    end if;
    if has_function_privilege('anon', 'public.consume_public_form_attempt(text, integer, interval)', 'execute') then
        raise exception 'anon can execute consume_public_form_attempt';
    end if;
    -- authenticated must not reach the signup write either: the only
    -- caller is the Edge Function's service role.
    if has_function_privilege('authenticated', 'public.join_practice_waitlist(text, text)', 'execute') then
        raise exception 'authenticated can execute join_practice_waitlist';
    end if;
    if has_table_privilege('anon', 'public.public_form_rate_limits', 'select') then
        raise exception 'anon can read the rate-limit table';
    end if;
    if has_table_privilege('authenticated', 'public.public_form_rate_limits', 'select') then
        raise exception 'authenticated can read the rate-limit table';
    end if;

    -- 5b. The write creates ONLY what it is allowed to, proved by running
    --     it and rolling back. Counts before, inside a subtransaction that
    --     raises — PL/pgSQL variables survive the rollback, rows do not.
    select count(*) into v_contacts_before from public.contacts;
    select count(*) into v_deals_before    from public.deals;
    select count(*) into v_apps_before     from public.applications;
    select count(*) into v_tasks_before    from public.tasks;
    select count(*) into v_enroll_before   from public.enrollments;
    select count(*) into v_calls_before    from public.sales_calls;

    begin
        v_result := public.join_practice_waitlist(
            'zz-probe-practice@example.invalid', 'public_form');

        if v_result->>'status' <> 'joined' then
            raise exception 'a new address was answered %, not joined', v_result->>'status';
        end if;

        select count(*) into v_count from public.contacts;
        if v_count <> v_contacts_before + 1 then
            raise exception 'expected exactly one new Contact, got %', v_count - v_contacts_before;
        end if;

        select count(*) into v_count from public.waitlist_entries
         where offer_id = v_offer and status = 'waiting'
           and source = 'public_form';
        if v_count < 1 then
            raise exception 'no waitlist place was recorded';
        end if;

        -- The things it must NEVER create.
        select count(*) into v_count from public.deals;
        if v_count <> v_deals_before then
            raise exception 'signup created % Opportunity/ies', v_count - v_deals_before;
        end if;
        select count(*) into v_count from public.applications;
        if v_count <> v_apps_before then
            raise exception 'signup created % application(s)', v_count - v_apps_before;
        end if;
        select count(*) into v_count from public.tasks;
        if v_count <> v_tasks_before then
            raise exception 'signup created % task(s)', v_count - v_tasks_before;
        end if;
        select count(*) into v_count from public.enrollments;
        if v_count <> v_enroll_before then
            raise exception 'signup created % enrollment(s)', v_count - v_enroll_before;
        end if;
        select count(*) into v_count from public.sales_calls;
        if v_count <> v_calls_before then
            raise exception 'signup created % sales call(s)', v_count - v_calls_before;
        end if;

        -- Submitting twice records one place, not two.
        v_result := public.join_practice_waitlist(
            'ZZ-Probe-Practice@Example.Invalid', 'public_form');
        if v_result->>'status' <> 'already-waiting' then
            raise exception 'a repeat submission answered %, not already-waiting',
                v_result->>'status';
        end if;
        select count(*) into v_count from public.waitlist_entries
         where offer_id = v_offer and status in ('waiting', 'invited');
        raise notice 'repeat submission left % active place(s) on The Practice', v_count;

        -- And a malformed address writes nothing.
        v_result := public.join_practice_waitlist('not-an-email', 'public_form');
        if v_result->>'status' <> 'invalid-email' then
            raise exception 'a malformed address answered %', v_result->>'status';
        end if;

        raise exception 'ZZ_PRACTICE_SIGNUP_PROBE_ROLLBACK';
    exception
        when others then
            if sqlerrm <> 'ZZ_PRACTICE_SIGNUP_PROBE_ROLLBACK' then
                raise;
            end if;
    end;

    -- 5c. Nothing survived the probe.
    select count(*) into v_count from public.contacts;
    if v_count <> v_contacts_before then
        raise exception 'the probe leaked % Contact(s)', v_count - v_contacts_before;
    end if;
    select count(*) into v_count from public.practice_waitlist_signup_reviews;
    if v_count <> 0 then
        raise exception 'the probe leaked % review(s)', v_count;
    end if;

    raise notice 'Practice signup: one transaction, one Contact, one place, nothing else';
end $$;

commit;
