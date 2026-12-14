-- Login role of the MCP edge function (supabase/functions/mcp/rlsPostgres.ts).
-- It is a member of `authenticated` only, so a query that rewrites the `role`
-- setting cannot reach postgres or service_role: Postgres checks SET ROLE
-- against the login role. NOINHERIT: no privileges until the transaction's
-- SET ROLE. No password here: the function sets one derived from the postgres
-- password. Roles are not part of supabase/schemas, hence this hand-written
-- migration.
do $$
begin
  if not exists (select from pg_roles where rolname = 'mcp_authenticator') then
    create role mcp_authenticator login noinherit;
  end if;
end $$;

grant authenticated to mcp_authenticator;
