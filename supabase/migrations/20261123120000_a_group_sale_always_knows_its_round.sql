-- A GROUP SALE ALWAYS KNOWS ITS ROUND, AND LEIF CAN PLACE A CLIENT IN ONE.
--
-- Brea Burkard (contact 26, Opportunity 210) was won into Growing Yourself
-- Up with deals.cohort_id null. A client's programme and round are both
-- read from the Deal, so she vanished from programme management -- absent
-- from January 2027, filed under "No cohort assigned" -- and
-- handle_deal_won() gave her no start week, because it snapshots the
-- round's dates and there was no round. review_application() refused a
-- cohortless group sale; nothing else did.
--
-- 1. derive_group_cohort_id(): DERIVE, THEN REFUSE. The round an approved
--    same-offer Application names, else the only accepting round, else a
--    refusal. Shares offer_accepting_cohorts() with review_application().
-- 2. handle_deal_saved() enforces it on the TRANSITION into Won, for every
--    path (sales-call outcome, accept_sale, import, edit). BEFORE, so
--    handle_deal_won() sees the round and dates the Enrollment. Migration
--    mode is untouched, and an already-won cohortless Deal stays writable.
-- 3. assign_client_cohort(): Client -> Edit -> Cohort. Sets the round and
--    the Enrollment dates it implies together, and refuses wherever moving
--    the round could contradict something consequential (a round already
--    started, sessions on record, a balance payment collected, a live
--    Stripe schedule anchored in another month). Never calls Stripe.
-- 4. record_recommended_programme_change() now records EVERY pre-enrollment
--    offer change ('edit' when no recommendation explains it). It returned
--    without writing for a direct edit, which is why Brea's LE -> GYU move
--    left no history. That history is not reconstructable and is not
--    invented here.
--
-- Deterministic: functions, one widened CHECK, grants. Repairs no rows.
-- Brea's own repair is Leif's Client -> Edit -> Cohort after deployment.

begin;

alter table public.deal_offer_events
  drop constraint if exists deal_offer_events_source_check;
alter table public.deal_offer_events
  add constraint deal_offer_events_source_check
  check (source in ('app', 'edit', 'migration', 'reconstructed'));

create or replace function public.derive_group_cohort_id(
  p_opportunity_id bigint,
  p_offer_id bigint
) returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $fn$
declare
  v_type text;
  v_intended bigint;
  v_count int;
  v_only bigint;
begin
  select type into v_type from offers where id = p_offer_id;
  if v_type is null then
    return jsonb_build_object('status', 'offer-invalid');
  end if;
  if v_type <> 'group' then
    return jsonb_build_object('status', 'not-group');
  end if;

  select a.intended_cohort_id into v_intended
    from applications a
   where a.opportunity_id = p_opportunity_id
     and a.status = 'approved'
     and a.offer_id = p_offer_id
     and a.intended_cohort_id is not null
   order by a.id desc
   limit 1;
  if v_intended is not null
     and exists (select 1 from public.offer_accepting_cohorts(p_offer_id) c
                  where c.id = v_intended)
  then
    return jsonb_build_object('status', 'derived-from-application',
      'cohort_id', v_intended);
  end if;

  select count(*) into v_count from public.offer_accepting_cohorts(p_offer_id);
  if v_count = 0 then
    return jsonb_build_object('status', 'no-eligible-cohort', 'offer_id', p_offer_id);
  end if;
  if v_count = 1 then
    select c.id into v_only from public.offer_accepting_cohorts(p_offer_id) c;
    return jsonb_build_object('status', 'derived-only-candidate', 'cohort_id', v_only);
  end if;
  return jsonb_build_object('status', 'cohort-choice-required',
    'offer_id', p_offer_id,
    'candidates', (select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name)
                     order by c.applications_close_at nulls last, c.id)
                     from public.offer_accepting_cohorts(p_offer_id) c));
end;
$fn$;

CREATE OR REPLACE FUNCTION "public"."handle_deal_saved"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  v_offer offers%ROWTYPE;
  v_cohort_offer_id bigint;
  v_contact contacts%ROWTYPE;
  v_option_offer_id bigint;
  v_option_pricing_mode text;
  v_rows int;
  v_derived jsonb;
begin
  -- Won is a SALES fact: the prospect accepted. Not paid, not enrolled,
  -- not onboarded (20260918180000). Still not something to type into a
  -- field by hand, because handle_deal_won() turns it into an Enrollment,
  -- an onboarding checklist and possibly a claimed scholarship slot.
  if new.stage = 'won'
     and (tg_op = 'INSERT' or old.stage is distinct from 'won')
     and current_user in ('anon', 'authenticated')
  then
    raise exception 'Deal % cannot be set to Won by editing its stage — record the sale through the sales-call outcome or the prospect decision', new.id;
  end if;

  select * into v_offer from offers where id = new.offer_id;
  if v_offer.id is null then
    raise exception 'Invalid offer_id %', new.offer_id;
  end if;

  if new.cohort_id is not null then
    select offer_id into v_cohort_offer_id from cohorts where id = new.cohort_id;
    if v_cohort_offer_id is null then
      raise exception 'Invalid cohort_id %', new.cohort_id;
    end if;
    if v_offer.type <> 'group' then
      raise exception 'cohort_id can only be set on a group offer (offer_id %)', new.offer_id;
    end if;
    if v_cohort_offer_id <> new.offer_id then
      raise exception 'cohort_id % does not belong to offer_id %', new.cohort_id, new.offer_id;
    end if;
  end if;

  if current_setting('app.migration_mode', true) is distinct from 'true' then
    if tg_op = 'UPDATE' and old.stage = 'won' and new.pricing_mode is distinct from old.pricing_mode then
      raise exception 'Cannot change pricing_mode on deal % once it has reached Won', new.id;
    end if;

    -- An enrolled client's programme is not a form field. Changing it leaves
    -- an Enrollment, an onboarding checklist and its Tasks describing a
    -- programme nobody bought — which is what happened to Jenna Smith, three
    -- minutes after her sale.
    if tg_op = 'UPDATE'
       and new.offer_id is distinct from old.offer_id
       and current_user in ('anon', 'authenticated')
       and exists (select 1 from enrollments where opportunity_id = new.id)
    then
      raise exception 'Opportunity % has an Enrollment: move the client with transfer_enrolled_opportunity_offer() rather than editing the offer, so their onboarding and Tasks follow', new.id;
    end if;

    -- A group sale always knows its round (20261123120000). On the
    -- TRANSITION into Won, a group Opportunity with no round takes the one
    -- derive_group_cohort_id() can name, or the sale is refused: derive,
    -- then refuse, never guess. BEFORE, so handle_deal_won() (AFTER) sees
    -- the round and gives the Enrollment its dates. An already-won
    -- cohortless Deal is existing data to repair, not a row made
    -- unwritable, and migration mode (above) is untouched.
    if v_offer.type = 'group'
       and new.cohort_id is null
       and new.stage = 'won'
       and new.outcome is null
       and new.archived_at is null
       and (tg_op = 'INSERT' or old.stage is distinct from 'won')
    then
      v_derived := public.derive_group_cohort_id(new.id, new.offer_id);
      if v_derived->>'cohort_id' is not null then
        new.cohort_id := (v_derived->>'cohort_id')::bigint;
      else
        raise exception 'Opportunity % cannot be won into % without a round (%) -- choose the round, or open one',
          new.id, v_offer.name, v_derived->>'status';
      end if;
    end if;

    if tg_op = 'INSERT' and new.pricing_mode = 'scholarship' then
      raise exception 'A new Opportunity cannot be created directly as scholarship — grant scholarship pricing via Deal edit after creation';
    end if;

    if tg_op = 'UPDATE'
       and old.pricing_mode = 'scholarship'
       and new.offer_id is distinct from old.offer_id
    then
      raise exception 'Cannot change offer_id on deal % while it holds a scholarship reservation — release scholarship pricing first', new.id;
    end if;

    if tg_op = 'UPDATE' and new.pricing_mode is distinct from old.pricing_mode then
      if new.pricing_mode = 'scholarship' then
        if v_offer.scholarship_price is null then
          raise exception 'Offer % has no scholarship price configured', new.offer_id;
        end if;

        insert into scholarship_slots (offer_id, holder_deal_id, reserved_at)
        values (new.offer_id, new.id, now())
        on conflict (offer_id) do update
          set holder_deal_id = excluded.holder_deal_id,
              reserved_at = excluded.reserved_at
          where scholarship_slots.holder_deal_id is null
            and scholarship_slots.holder_enrollment_id is null;
        get diagnostics v_rows = row_count;
        if v_rows = 0 then
          raise exception 'Scholarship slot for offer % is already held', new.offer_id;
        end if;

        insert into scholarship_slot_events (offer_id, deal_id, event_type, occurred_at)
        values (new.offer_id, new.id, 'scholarship_granted', now());
      elsif old.pricing_mode = 'scholarship' then
        update scholarship_slots
          set holder_deal_id = null, reserved_at = null, updated_at = now()
          where offer_id = old.offer_id and holder_deal_id = new.id;

        insert into scholarship_slot_events (offer_id, deal_id, event_type, occurred_at)
        values (old.offer_id, new.id, 'scholarship_released', now());
      end if;
    end if;
  end if;

  if tg_op = 'INSERT'
     or new.offer_id is distinct from old.offer_id
     or new.pricing_mode is distinct from old.pricing_mode
  then
    new.offer_name_snapshot := v_offer.name;
    new.offer_price_snapshot := case
      when new.pricing_mode = 'scholarship' then v_offer.scholarship_price
      else v_offer.current_price
    end;
  end if;

  if new.selected_payment_option_id is not null
     and (tg_op = 'INSERT'
          or new.selected_payment_option_id is distinct from old.selected_payment_option_id
          or new.pricing_mode is distinct from old.pricing_mode)
  then
    select offer_id, pricing_mode, total, installments, installment_amount
      into v_option_offer_id, v_option_pricing_mode,
           new.selected_payment_total, new.selected_installment_count, new.selected_installment_amount
      from offer_payment_options
      where id = new.selected_payment_option_id;

    if v_option_offer_id is null then
      raise exception 'Invalid selected_payment_option_id %', new.selected_payment_option_id;
    end if;
    if v_option_offer_id <> new.offer_id or v_option_pricing_mode <> new.pricing_mode then
      raise exception 'Payment option % does not match deal %''s offer/pricing_mode', new.selected_payment_option_id, new.id;
    end if;
  end if;

  select * into v_contact from contacts where id = new.contact_id;
  if v_contact.id is not null then
    new.name := trim(both ' ' from coalesce(v_contact.first_name, '') || ' ' || coalesce(v_contact.last_name, ''));
  end if;

  return new;
end;
$$;

create or replace function public.record_recommended_programme_change()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_recommended boolean;
begin
  -- An enrolled client's move belongs to
  -- transfer_enrolled_opportunity_offer(), which records it itself, so each
  -- change has exactly one row.
  if exists (select 1 from enrollments where opportunity_id = new.id) then
    return null;
  end if;

  -- A replay cannot double the history.
  if exists (
    select 1 from deal_offer_events e
     where e.opportunity_id = new.id
       and e.from_offer_id = old.offer_id
       and e.to_offer_id = new.offer_id
  ) then
    return null;
  end if;

  -- 20261123120000: this used to return WITHOUT WRITING unless a
  -- recommendation explained the move, so a direct pre-enrollment offer edit
  -- changed the programme silently. Brea Burkard's LE -> GYU change, which
  -- Leif remembers, left no trace for exactly that reason. Every change is
  -- now recorded, saying whether a recommendation explains it.
  v_recommended := exists (
    select 1 from applications a
     where a.opportunity_id = new.id
       and a.status = 'offered_other_programme'
       and a.recommended_offer_id = new.offer_id
  );

  insert into deal_offer_events
    (opportunity_id, enrollment_id, from_offer_id, to_offer_id, source, note)
  values (
    new.id, null, old.offer_id, new.offer_id,
    case when v_recommended then 'app' else 'edit' end,
    case when v_recommended
      then 'The sales path moved because their application was answered with a recommendation to the other programme. The application itself still records the programme they applied for.'
      else 'The programme on this Opportunity was changed directly, before the client was enrolled. What they applied for is unchanged on the Application.'
    end);

  return null;
end;
$$;

create or replace function public.assign_client_cohort(
  p_opportunity_id bigint,
  p_cohort_id bigint
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_deal deals%rowtype;
  v_offer offers%rowtype;
  v_to cohorts%rowtype;
  v_from cohorts%rowtype;
  v_enrollment enrollments%rowtype;
  v_today date := (now() at time zone 'America/Denver')::date;
  v_plan_start date;
begin
  if p_cohort_id is null then
    return jsonb_build_object('status', 'cohort-required',
      'reason', 'A group programme client needs a round.');
  end if;

  select * into v_deal from deals where id = p_opportunity_id for update;
  if not found then
    return jsonb_build_object('status', 'not-found');
  end if;
  select * into v_offer from offers where id = v_deal.offer_id;
  if v_offer.type is distinct from 'group' then
    return jsonb_build_object('status', 'not-group',
      'reason', 'This programme has no rounds.');
  end if;

  select * into v_enrollment from enrollments
   where opportunity_id = v_deal.id for update;
  if v_enrollment.id is null
     or v_enrollment.status in ('completed', 'withdrawn', 'ended') then
    return jsonb_build_object('status', 'not-a-current-client',
      'reason', 'Only a current client can be placed in a round here.');
  end if;

  select * into v_to from cohorts where id = p_cohort_id;
  if v_to.id is null or v_to.offer_id <> v_deal.offer_id then
    return jsonb_build_object('status', 'cohort-invalid',
      'reason', format('That round is not part of %s.', v_offer.name));
  end if;

  -- Idempotent: the same round is an answer, not a second write.
  if v_deal.cohort_id = p_cohort_id then
    return jsonb_build_object('status', 'no-change',
      'opportunity_id', v_deal.id, 'cohort_id', p_cohort_id,
      'enrollment_id', v_enrollment.id,
      'start_date', v_enrollment.start_date);
  end if;

  if v_to.program_start_at is null or v_to.program_start_at::date <= v_today then
    return jsonb_build_object('status', 'cohort-started',
      'reason', format('%s has already started, so a client cannot be placed in it from here.', v_to.name));
  end if;

  if v_deal.cohort_id is not null then
    select * into v_from from cohorts where id = v_deal.cohort_id;
    if v_from.program_start_at is not null and v_from.program_start_at::date <= v_today then
      return jsonb_build_object('status', 'programme-started',
        'reason', format('%s has already started for this client. Moving them to another round is not something to do from here.', v_from.name));
    end if;
  end if;

  if exists (select 1 from client_sessions where enrollment_id = v_enrollment.id) then
    return jsonb_build_object('status', 'sessions-recorded',
      'reason', 'This client already has sessions on record, so their round cannot be moved from here.');
  end if;

  -- Money that has already moved against a start month is not re-anchored.
  if exists (select 1 from deal_payment_schedule_items i
              where i.deal_id = v_deal.id and i.status = 'paid'
                and i.sequence > 1) then
    return jsonb_build_object('status', 'balance-already-started',
      'reason', 'A balance payment has already been collected for this client, so their start month cannot move from here.');
  end if;
  select p.started_at::date into v_plan_start
    from deal_stripe_plan_objects p
   where p.deal_id = v_deal.id and p.is_current
   order by p.id desc limit 1;
  if v_plan_start is not null
     and date_trunc('month', v_plan_start) <> date_trunc('month', v_to.program_start_at::date) then
    return jsonb_build_object('status', 'payment-schedule-anchored',
      'reason', format('Their payment schedule in Stripe starts in %s, and %s starts in a different month. Change the payment schedule first, or choose a round in that month.',
                       to_char(v_plan_start, 'FMMonth YYYY'), v_to.name));
  end if;

  update deals set cohort_id = p_cohort_id where id = v_deal.id;

  -- The round owns a group client's START: it is what Leif published when
  -- she created it, so it is owner-stated, exactly as handle_deal_won()
  -- records it for a sale won into a round. The END is not touched: a
  -- recorded end date is somebody's decision, never arithmetic
  -- (contracts/capacity/startWeekIsOwnerStated.test.ts).
  update enrollments
     set start_date = v_to.program_start_at::date,
         start_date_source = 'owner'
   where id = v_enrollment.id;

  return jsonb_build_object('status', 'assigned',
    'opportunity_id', v_deal.id,
    'from_cohort_id', v_deal.cohort_id,
    'cohort_id', p_cohort_id,
    'cohort_name', v_to.name,
    'enrollment_id', v_enrollment.id,
    'start_date', v_to.program_start_at::date);
end;
$fn$;

revoke all on function public.derive_group_cohort_id(bigint, bigint) from public, anon, authenticated;
-- service_role keeps EXECUTE: handle_deal_saved() runs as its CALLER, and the
-- service paths (Edge Functions, imports) win sales. A browser cannot move a
-- Deal to Won at all, and the canonical win paths run as the owner.
grant execute on function public.derive_group_cohort_id(bigint, bigint) to service_role;
revoke all on function public.assign_client_cohort(bigint, bigint) from public, anon;
grant execute on function public.assign_client_cohort(bigint, bigint) to authenticated;
grant execute on function public.assign_client_cohort(bigint, bigint) to service_role;

do $$
begin
  if to_regprocedure('public.derive_group_cohort_id(bigint, bigint)') is null then
    raise exception 'nothing decides which round a group sale belongs to';
  end if;
  if to_regprocedure('public.assign_client_cohort(bigint, bigint)') is null then
    raise exception 'nothing can place a client in a round';
  end if;
  -- The guard is IN the write authority, not beside it.
  if regexp_replace(pg_get_functiondef('public.handle_deal_saved()'::regprocedure),
       '--[^' || chr(10) || ']*', '', 'g') not like '%derive_group_cohort_id%' then
    raise exception 'handle_deal_saved() does not derive a missing round';
  end if;
  if not exists (select 1 from pg_constraint
                  where conname = 'deal_offer_events_source_check'
                    and pg_get_constraintdef(oid) like '%edit%') then
    raise exception 'a direct edit is not a recognised offer-event source';
  end if;
  if has_function_privilege('authenticated', 'public.derive_group_cohort_id(bigint, bigint)', 'EXECUTE')
     or has_function_privilege('anon', 'public.assign_client_cohort(bigint, bigint)', 'EXECUTE') then
    raise exception 'cohort functions are reachable by the wrong roles';
  end if;
end;
$$;

commit;
