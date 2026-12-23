--
-- Roles
-- This file declares the database roles the CRM adds to the Supabase ones.
-- Roles belong to the server, not to a schema, so `supabase db diff` ignores
-- them: write the migration by hand after a change here.
--

-- Login role of the MCP edge function (supabase/functions/mcp/rlsPostgres.ts).
-- Member of `authenticated` only: Postgres checks SET ROLE against the login
-- role, so the function's SQL cannot become postgres. NOINHERIT: no privileges
-- until the transaction's SET ROLE. The function sets the password.
do $$
begin
  if not exists (select from pg_roles where rolname = 'mcp_authenticator') then
    create role mcp_authenticator login noinherit;
  end if;
end $$;

grant authenticated to mcp_authenticator;
