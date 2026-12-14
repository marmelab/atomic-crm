// RLS-scoped SQL execution for the MCP tools.
//
// Replaces @supabase/server's withPostgresClient, which runs every query as
// `begin; set_config(claims); set local role; <sql>; commit` and offers no way
// to extend that prelude. The pool logs in as LOGIN_ROLE, a member of
// `authenticated` only: Postgres checks SET ROLE against the login role, so a
// statement that rewrites the `role` setting (through a function the SQL
// validator missed) cannot switch to postgres or service_role. The claims
// setting, on the other hand, stays writable by any role: the validator's
// function allowlist is what keeps a query from posing as another user.
//
// This module has no npm: imports on purpose: it only needs the `query` and
// `release` shape of a pg client, so the unit tests drive it with a stub.

import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";

export interface SqlQueryResult {
  rows: unknown[];
}

export interface SqlQueryConfig {
  text: string;
  values?: unknown[];
  queryMode: "extended";
}

export interface SqlClient {
  query(
    textOrConfig: string | SqlQueryConfig,
    params?: unknown[],
  ): Promise<SqlQueryResult>;
  release(destroy?: boolean): void;
}

export interface SqlPool {
  connect(): Promise<SqlClient>;
}

export interface QueryOptions {
  // Runs the statement in a READ ONLY transaction: Postgres then refuses any
  // write, including those hidden inside a volatile function called from a
  // SELECT (merge_contacts, pg_net's request queue...).
  readOnly?: boolean;
}

export interface RlsPostgres {
  query(
    text: string,
    params?: unknown[],
    options?: QueryOptions,
  ): Promise<unknown[]>;
}

// Only role the MCP endpoint ever assumes. withSupabase({ auth: "user" })
// already guarantees a user token; refusing anything else here means a
// surprising claim can never widen the role instead of silently narrowing it.
const ALLOWED_ROLE = "authenticated";

// Created by the mcp_authenticator_role migration: LOGIN NOINHERIT, member of
// `authenticated` only.
const LOGIN_ROLE = "mcp_authenticator";

const INVALID_PASSWORD = "28P01";

// SUPABASE_DB_URL logs in as postgres. The login role connects to the same
// database with a password derived from the postgres one: every isolate
// computes the same value, there is no secret to configure, and rotating the
// postgres password rotates this one. The pooler names users
// `<role>.<project-ref>`, a direct connection just `<role>`.
export function loginRoleUrl(adminUrl: URL): URL {
  const url = new URL(adminUrl);
  url.username = adminUrl.username.replace(/^[^.]*/, LOGIN_ROLE);
  url.password = createHmac("sha256", decodeURIComponent(adminUrl.password))
    .update(LOGIN_ROLE)
    .digest("hex");
  return url;
}

// SCRAM-SHA-256 verifier of a password, in the format Postgres stores.
// ALTER ROLE ... PASSWORD accepts it as is, so the password itself never
// appears in the statement (log_statement = ddl writes it to the logs).
export function scramVerifier(
  password: string,
  salt = randomBytes(16),
): string {
  const iterations = 4096;
  const saltedPassword = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  const hmac = (text: string) =>
    createHmac("sha256", saltedPassword).update(text).digest();
  const storedKey = createHash("sha256").update(hmac("Client Key")).digest();
  const serverKey = hmac("Server Key");
  return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${storedKey.toString("base64")}:${serverKey.toString("base64")}`;
}

export interface AdminClient {
  connect(): Promise<unknown>;
  query(text: string): Promise<unknown>;
  end(): Promise<unknown>;
}

// Opens the pool that logs in as LOGIN_ROLE, never as postgres. The first
// connection checks the derived password; when it is refused (first
// deployment, or the postgres password changed), postgres sets it once and
// the pool goes on.
export async function openLoginPool(
  adminUrl: URL,
  createPool: (url: URL) => SqlPool,
  createAdminClient: (url: URL) => AdminClient,
): Promise<SqlPool> {
  const loginUrl = loginRoleUrl(adminUrl);
  const pool = createPool(loginUrl);
  try {
    (await pool.connect()).release();
  } catch (error) {
    if ((error as { code?: string }).code !== INVALID_PASSWORD) {
      throw error;
    }
    const admin = createAdminClient(adminUrl);
    await admin.connect();
    try {
      await admin.query(
        `alter role ${LOGIN_ROLE} with password '${scramVerifier(loginUrl.password)}'`,
      );
    } finally {
      await admin.end();
    }
  }
  return pool;
}

// Same budget as the `authenticated` role gets through PostgREST. That role
// setting does not apply here: statement_timeout from a role's config is read
// at login, and this connection logs in as LOGIN_ROLE, not as `authenticated`.
export const STATEMENT_TIMEOUT = "8s";

// Only `public` (pg_catalog stays implicit). `extensions` and `net` hold the
// http functions that let a query make the database issue HTTP requests;
// keeping them off the search_path means an unqualified `http_get(...)` does
// not resolve, whatever the SQL validator did or did not catch. Functions in
// `public` carry their own `SET search_path`, so they are unaffected.
export const SEARCH_PATH = "public";

const PERMISSION_DENIED = "42501";

function resolveRole(claims: Record<string, unknown>): string {
  const requested = claims.role;
  if (requested !== ALLOWED_ROLE) {
    throw new Error(
      `Unsupported role ${JSON.stringify(requested)}: the MCP server only runs queries as "${ALLOWED_ROLE}".`,
    );
  }
  return requested;
}

async function runInTransaction(
  client: SqlClient,
  claims: Record<string, unknown>,
  role: string,
  text: string,
  params: unknown[] | undefined,
  options: QueryOptions,
): Promise<unknown[]> {
  await client.query("begin");
  await client.query(`select set_config('request.jwt.claims', $1, true)`, [
    JSON.stringify(claims),
  ]);
  await client.query(`set local role "${role}"`);
  await client.query(`set local search_path = ${SEARCH_PATH}`);
  await client.query(`set local statement_timeout = '${STATEMENT_TIMEOUT}'`);
  if (options.readOnly) {
    await client.query("set transaction read only");
  }
  // The extended query protocol runs the text as a single statement.
  const result = await client.query({
    text,
    values: params,
    queryMode: "extended",
  });
  await client.query("commit");
  return result.rows;
}

export function createRlsPostgres(
  pool: SqlPool,
  claims: Record<string, unknown>,
): RlsPostgres {
  const role = resolveRole(claims);
  return {
    async query(text, params, options = {}) {
      const client = await pool.connect();
      let poisoned = false;
      try {
        return await runInTransaction(
          client,
          claims,
          role,
          text,
          params,
          options,
        );
      } catch (error) {
        try {
          await client.query("rollback");
        } catch {
          // The connection is in an unknown state: drop it from the pool.
          poisoned = true;
        }
        if (
          error instanceof Error &&
          (error as { code?: string }).code === PERMISSION_DENIED
        ) {
          error.message += ` (queries run as the caller's role '${role}'; grant that role the table privileges it needs, e.g. "grant select on <table> to ${role}")`;
        }
        throw error;
      } finally {
        if (!poisoned) {
          // The pool is shared by every caller: drop whatever session state
          // the statement may have left behind (session-level advisory locks,
          // LISTEN, temp objects...) so nothing carries over to the next
          // request.
          try {
            await client.query("discard all");
          } catch {
            poisoned = true;
          }
        }
        client.release(poisoned);
      }
    },
  };
}
