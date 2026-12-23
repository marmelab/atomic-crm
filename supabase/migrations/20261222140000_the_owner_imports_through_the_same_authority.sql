-- Importing the Squarespace list goes through the same door as a signup.
--
-- `join_practice_waitlist()` already decides every case correctly and
-- idempotently: it reuses a Contact, refuses to guess an ambiguous one,
-- refuses to silently re-add somebody Leif removed, and creates at most
-- one place. An importer that wrote rows itself would be a second
-- implementation of all of that, and the second one is always the one
-- that drifts.
--
-- So the importer calls that function. The only thing standing in its way
-- is a grant: the signup function is deliberately revoked from
-- `authenticated`, because its only caller is the Edge Function's service
-- role. A SECURITY DEFINER wrapper runs as its owner, so it can delegate
-- regardless of who is asking, and the narrower grant on the public
-- function stays exactly as it is.
--
-- The difference between the two doors is what they tell the caller.
-- The public form gets one undifferentiated sentence, because
-- distinguishing outcomes there would let anybody test an address. Leif
-- gets the real status, because deciding what to do about `ambiguous` and
-- `previously-removed` is the entire point of the import preview.

begin;

create or replace function public.import_practice_waitlist_email(
    p_email text
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
    v_result jsonb;
begin
    -- 'manual' because that is what it is: Leif bringing a list across by
    -- hand. 'public_form' would claim these people filled in a form that
    -- did not exist when they signed up, and the waitlist's own source
    -- column is read as provenance elsewhere.
    v_result := public.join_practice_waitlist(p_email, 'manual');
    return v_result;
end;
$$;

comment on function public.import_practice_waitlist_email(text) is
  'Owner-facing import of one address onto The Practice waitlist. Delegates every decision to join_practice_waitlist() so there is one implementation of "what does this address mean", and returns its real status because the importer must show the owner which rows need him.';

-- Same posture as every other owner action: the signed-in CRM, nobody
-- else. A grant does not revoke PUBLIC, so the revoke comes first.
revoke all on function public.import_practice_waitlist_email(text)
    from public, anon, authenticated;
grant execute on function public.import_practice_waitlist_email(text)
    to authenticated, service_role;

do $$
declare
    v_count int;
    v_before int;
    v_result jsonb;
begin
    -- anon must not reach it, and the PUBLIC default must be gone.
    if has_function_privilege('anon', 'public.import_practice_waitlist_email(text)', 'execute') then
        raise exception 'anon can execute import_practice_waitlist_email';
    end if;
    -- The public signup function's own grant is unchanged by this
    -- migration: authenticated still cannot call it directly.
    if has_function_privilege('authenticated', 'public.join_practice_waitlist(text, text)', 'execute') then
        raise exception 'the wrapper widened the public signup grant';
    end if;

    -- It really does delegate, and it really is idempotent. Proved by
    -- running it twice inside a subtransaction that rolls back.
    select count(*) into v_before from public.contacts;
    begin
        v_result := public.import_practice_waitlist_email('zz-import-probe@example.invalid');
        if v_result->>'status' <> 'joined' then
            raise exception 'first import answered %, not joined', v_result->>'status';
        end if;

        v_result := public.import_practice_waitlist_email('ZZ-Import-Probe@Example.Invalid');
        if v_result->>'status' <> 'already-waiting' then
            raise exception 'second import answered %, not already-waiting', v_result->>'status';
        end if;

        select count(*) into v_count from public.contacts;
        if v_count <> v_before + 1 then
            raise exception 'two imports of one address made % Contacts', v_count - v_before;
        end if;

        -- And the source says how they arrived.
        select count(*) into v_count
          from public.waitlist_entries w
          join public.offers o on o.id = w.offer_id
         where o.name = 'The Practice' and w.source = 'manual';
        if v_count < 1 then
            raise exception 'the imported place did not record source = manual';
        end if;

        raise exception 'ZZ_IMPORT_PROBE_ROLLBACK';
    exception
        when others then
            if sqlerrm <> 'ZZ_IMPORT_PROBE_ROLLBACK' then
                raise;
            end if;
    end;

    select count(*) into v_count from public.contacts;
    if v_count <> v_before then
        raise exception 'the probe leaked % Contact(s)', v_count - v_before;
    end if;
end $$;

commit;
