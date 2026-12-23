create extension if not exists "pg_cron" with schema "pg_catalog";

drop view if exists "public"."activity_log";


  create table "public"."activity_log" (
    "id" bigint generated always as identity not null,
    "date" timestamp with time zone not null default now(),
    "type" text not null,
    "sales_id" bigint,
    "company_id" bigint,
    "contact_id" bigint,
    "deal_id" bigint,
    "contact_note_id" bigint,
    "deal_note_id" bigint,
    "company_name" text,
    "contact_name" text,
    "deal_name" text
      );


alter table "public"."activity_log" enable row level security;

CREATE INDEX activity_log_company_id_date_idx ON public.activity_log USING btree (company_id, date DESC);

CREATE INDEX activity_log_contact_id_idx ON public.activity_log USING btree (contact_id);

CREATE INDEX activity_log_contact_note_id_idx ON public.activity_log USING btree (contact_note_id);

CREATE INDEX activity_log_date_idx ON public.activity_log USING btree (date DESC);

CREATE INDEX activity_log_deal_id_idx ON public.activity_log USING btree (deal_id);

CREATE INDEX activity_log_deal_note_id_idx ON public.activity_log USING btree (deal_note_id);

CREATE UNIQUE INDEX activity_log_pkey ON public.activity_log USING btree (id);

alter table "public"."activity_log" add constraint "activity_log_pkey" PRIMARY KEY using index "activity_log_pkey";

alter table "public"."activity_log" add constraint "activity_log_company_id_fkey" FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE SET NULL not valid;

alter table "public"."activity_log" validate constraint "activity_log_company_id_fkey";

alter table "public"."activity_log" add constraint "activity_log_contact_id_fkey" FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE SET NULL not valid;

alter table "public"."activity_log" validate constraint "activity_log_contact_id_fkey";

alter table "public"."activity_log" add constraint "activity_log_contact_note_id_fkey" FOREIGN KEY (contact_note_id) REFERENCES public.contact_notes(id) ON DELETE SET NULL not valid;

alter table "public"."activity_log" validate constraint "activity_log_contact_note_id_fkey";

alter table "public"."activity_log" add constraint "activity_log_deal_id_fkey" FOREIGN KEY (deal_id) REFERENCES public.deals(id) ON DELETE SET NULL not valid;

alter table "public"."activity_log" validate constraint "activity_log_deal_id_fkey";

alter table "public"."activity_log" add constraint "activity_log_deal_note_id_fkey" FOREIGN KEY (deal_note_id) REFERENCES public.deal_notes(id) ON DELETE SET NULL not valid;

alter table "public"."activity_log" validate constraint "activity_log_deal_note_id_fkey";

alter table "public"."activity_log" add constraint "activity_log_sales_id_fkey" FOREIGN KEY (sales_id) REFERENCES public.sales(id) ON DELETE SET NULL not valid;

alter table "public"."activity_log" validate constraint "activity_log_sales_id_fkey";

set check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.log_activity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r jsonb;
  own_id bigint;
  entity text;
  author_id bigint;
  v_company_id bigint;
  v_contact_id bigint;
  v_deal_id bigint;
  v_contact_note_id bigint;
  v_deal_note_id bigint;
  v_company_name text;
  v_contact_name text;
  v_deal_name text;
begin
  -- A row whose parent is gone was deleted by a foreign key cascade: it is not
  -- logged (the "not found" checks below), so deleting a company logs a single entry

  if tg_op = 'DELETE' then
    -- The deleted row cannot be referenced anymore (own_id stays null): only its name is kept
    r := to_jsonb(old);
  else
    r := to_jsonb(new);
    own_id := (r->>'id')::bigint;
  end if;

  case tg_table_name
    when 'companies' then
      entity := 'company';
      v_company_id := own_id;
      v_company_name := r->>'name';
    when 'contacts' then
      entity := 'contact';
      v_contact_id := own_id;
      v_contact_name := nullif(concat_ws(' ', r->>'first_name', r->>'last_name'), '');
      v_company_id := (r->>'company_id')::bigint;
    when 'contact_notes' then
      entity := 'contactNote';
      v_contact_note_id := own_id;
      v_contact_id := (r->>'contact_id')::bigint;
      select nullif(concat_ws(' ', c.first_name, c.last_name), ''), c.company_id
        into v_contact_name, v_company_id
        from public.contacts c where c.id = v_contact_id;
      if not found then
        return null;
      end if;
    when 'deals' then
      entity := 'deal';
      v_deal_id := own_id;
      v_deal_name := r->>'name';
      v_company_id := (r->>'company_id')::bigint;
    when 'deal_notes' then
      entity := 'dealNote';
      v_deal_note_id := own_id;
      v_deal_id := (r->>'deal_id')::bigint;
      select d.name, d.company_id
        into v_deal_name, v_company_id
        from public.deals d where d.id = v_deal_id;
      if not found then
        return null;
      end if;
  end case;

  if v_company_name is null and v_company_id is not null then
    select c.name into v_company_name from public.companies c where c.id = v_company_id;
    if not found then
      return null;
    end if;
  end if;

  -- The author is the current user; without one (service role), the owner of the row
  select s.id into author_id from public.sales s where s.user_id = auth.uid();
  if author_id is null then
    select s.id into author_id from public.sales s where s.id = (r->>'sales_id')::bigint;
  end if;

  insert into public.activity_log (
    type, sales_id,
    company_id, contact_id, deal_id, contact_note_id, deal_note_id,
    company_name, contact_name, deal_name
  ) values (
    entity || case when tg_op = 'DELETE' then '.deleted' else '.created' end, author_id,
    v_company_id, v_contact_id, v_deal_id, v_contact_note_id, v_deal_note_id,
    v_company_name, v_contact_name, v_deal_name
  );

  return null;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.purge_activity_log()
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  -- Anything but a positive integer falls back to the default retention (3 months)
  delete from public.activity_log
  where date < now() - make_interval(months => coalesce(
    (
      select (config->>'activityLogRetentionMonths')::int
      from public.configuration
      where id = 1 and config->>'activityLogRetentionMonths' ~ '^[1-9][0-9]{0,3}$'
    ),
    3
  ));
$function$
;

-- Read-only for users: only the log_activity() trigger writes
revoke all on table "public"."activity_log" from "anon", "authenticated";

revoke all on function public.log_activity() from public, anon, authenticated;

revoke all on function public.purge_activity_log() from public, anon, authenticated;

grant select on table "public"."activity_log" to "authenticated";

grant delete on table "public"."activity_log" to "service_role";

grant insert on table "public"."activity_log" to "service_role";

grant references on table "public"."activity_log" to "service_role";

grant select on table "public"."activity_log" to "service_role";

grant trigger on table "public"."activity_log" to "service_role";

grant truncate on table "public"."activity_log" to "service_role";

grant update on table "public"."activity_log" to "service_role";


  create policy "Enable read access for authenticated users"
  on "public"."activity_log"
  as permissive
  for select
  to authenticated
using (true);


CREATE TRIGGER log_company_activity AFTER INSERT OR DELETE ON public.companies FOR EACH ROW EXECUTE FUNCTION public.log_activity();

CREATE TRIGGER log_contact_note_activity AFTER INSERT OR DELETE ON public.contact_notes FOR EACH ROW EXECUTE FUNCTION public.log_activity();

CREATE TRIGGER log_contact_activity AFTER INSERT OR DELETE ON public.contacts FOR EACH ROW EXECUTE FUNCTION public.log_activity();

CREATE TRIGGER log_deal_note_activity AFTER INSERT OR DELETE ON public.deal_notes FOR EACH ROW EXECUTE FUNCTION public.log_activity();

CREATE TRIGGER log_deal_activity AFTER INSERT OR DELETE ON public.deals FOR EACH ROW EXECUTE FUNCTION public.log_activity();

-- Backfill the creations of the last 3 months (the default retention) from the current data.
-- The author is the current owner of each row, the best information available.
insert into public.activity_log (
    date, type, sales_id,
    company_id, contact_id, deal_id, contact_note_id, deal_note_id,
    company_name, contact_name, deal_name
)
select * from (
    select
        c.created_at as date, 'company.created' as type, c.sales_id,
        c.id as company_id, null::bigint as contact_id, null::bigint as deal_id,
        null::bigint as contact_note_id, null::bigint as deal_note_id,
        c.name as company_name, null::text as contact_name, null::text as deal_name
    from public.companies c
    union all
    select
        co.first_seen, 'contact.created', co.sales_id,
        co.company_id, co.id, null, null, null,
        c.name, nullif(concat_ws(' ', co.first_name, co.last_name), ''), null
    from public.contacts co
        left join public.companies c on c.id = co.company_id
    union all
    select
        cn.date, 'contactNote.created', cn.sales_id,
        co.company_id, co.id, null, cn.id, null,
        c.name, nullif(concat_ws(' ', co.first_name, co.last_name), ''), null
    from public.contact_notes cn
        join public.contacts co on co.id = cn.contact_id
        left join public.companies c on c.id = co.company_id
    union all
    select
        d.created_at, 'deal.created', d.sales_id,
        d.company_id, null, d.id, null, null,
        c.name, null, d.name
    from public.deals d
        left join public.companies c on c.id = d.company_id
    union all
    select
        dn.date, 'dealNote.created', dn.sales_id,
        d.company_id, null, d.id, null, dn.id,
        c.name, null, d.name
    from public.deal_notes dn
        join public.deals d on d.id = dn.deal_id
        left join public.companies c on c.id = d.company_id
) events
where date > now() - interval '3 months'
order by date;

-- Purge the entries older than the configured retention, every night
select cron.schedule('purge_activity_log', '0 3 * * *', 'select public.purge_activity_log()');
