-- Login role of the MCP edge function (supabase/functions/mcp/rlsPostgres.ts).
-- Member of `authenticated` only: Postgres checks SET ROLE against the login
-- role, so the function's SQL cannot become postgres. NOINHERIT: no privileges
-- until the transaction's SET ROLE. The function sets the password. Roles are
-- not in supabase/schemas, hence this hand-written migration.
do $$
begin
  if not exists (select from pg_roles where rolname = 'mcp_authenticator') then
    create role mcp_authenticator login noinherit;
  end if;
end $$;

grant authenticated to mcp_authenticator;
