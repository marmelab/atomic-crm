// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  createRlsPostgres,
  loginRoleUrl,
  SEARCH_PATH,
  STATEMENT_TIMEOUT,
  type SqlClient,
  type SqlPool,
} from "./rlsPostgres";

interface RecordedQuery {
  text: string;
  params?: unknown[];
  queryMode?: "extended";
}

interface StubOptions {
  // Thrown when the user statement (anything that is not part of the
  // transaction prelude) runs.
  failUserStatement?: Error;
  failRollback?: boolean;
  failDiscard?: boolean;
}

const PRELUDE = new Set([
  "begin",
  "commit",
  "rollback",
  "discard all",
  "set transaction read only",
]);

function isPrelude(text: string): boolean {
  return (
    PRELUDE.has(text) ||
    text.startsWith("select set_config('request.jwt.claims'") ||
    text.startsWith("set local ")
  );
}

function stubPool(options: StubOptions = {}) {
  const queries: RecordedQuery[] = [];
  const releases: (boolean | undefined)[] = [];
  const client: SqlClient = {
    query: async (textOrConfig, params) => {
      const recorded: RecordedQuery =
        typeof textOrConfig === "string"
          ? { text: textOrConfig, params }
          : {
              text: textOrConfig.text,
              params: textOrConfig.values,
              queryMode: textOrConfig.queryMode,
            };
      const { text } = recorded;
      queries.push(recorded);
      if (text === "rollback" && options.failRollback) {
        throw new Error("connection lost");
      }
      if (text === "discard all" && options.failDiscard) {
        throw new Error("connection lost");
      }
      if (!isPrelude(text) && options.failUserStatement) {
        throw options.failUserStatement;
      }
      return { rows: [{ ok: true }] };
    },
    release: (destroy) => {
      releases.push(destroy);
    },
  };
  const pool: SqlPool = { connect: async () => client };
  return { pool, queries, releases };
}

const claims = { role: "authenticated", sub: "user-1" };

describe("createRlsPostgres", () => {
  it("wraps the statement in an RLS-scoped, search_path-pinned, time-limited transaction", async () => {
    // Arrange
    const { pool, queries, releases } = stubPool();
    const postgres = createRlsPostgres(pool, claims);

    // Act
    const rows = await postgres.query("select * from contacts");

    // Assert
    expect(queries.map((q) => q.text)).toEqual([
      "begin",
      "select set_config('request.jwt.claims', $1, true)",
      'set local role "authenticated"',
      `set local search_path = ${SEARCH_PATH}`,
      `set local statement_timeout = '${STATEMENT_TIMEOUT}'`,
      "select * from contacts",
      "commit",
      "discard all",
    ]);
    expect(queries[1].params).toEqual([JSON.stringify(claims)]);
    expect(rows).toEqual([{ ok: true }]);
    expect(releases).toEqual([false]);
  });

  it("pins the search_path to public only", () => {
    expect(SEARCH_PATH).toBe("public");
  });

  it("makes the transaction read only when asked", async () => {
    // Arrange
    const { pool, queries } = stubPool();
    const postgres = createRlsPostgres(pool, claims);

    // Act
    await postgres.query("select 1", undefined, { readOnly: true });

    // Assert
    const texts = queries.map((q) => q.text);
    expect(texts.indexOf("set transaction read only")).toBeGreaterThan(
      texts.indexOf('set local role "authenticated"'),
    );
    expect(texts.indexOf("set transaction read only")).toBeLessThan(
      texts.indexOf("select 1"),
    );
  });

  it("passes bind parameters through to the statement", async () => {
    // Arrange
    const { pool, queries } = stubPool();
    const postgres = createRlsPostgres(pool, claims);

    // Act
    await postgres.query(
      "update tasks set done_date = now() where id = $1",
      [42],
    );

    // Assert
    expect(queries.at(-3)).toEqual({
      text: "update tasks set done_date = now() where id = $1",
      params: [42],
      queryMode: "extended",
    });
  });

  it.each([
    ["without bind parameters", undefined],
    ["with bind parameters", [1]],
  ])(
    "sends the caller's statement over the extended protocol %s",
    async (_label, params) => {
      // Arrange
      const { pool, queries } = stubPool();
      const postgres = createRlsPostgres(pool, claims);
      const sql = "select * from contacts";

      // Act
      await postgres.query(sql, params, { readOnly: true });

      // Assert
      const statement = queries.find((q) => q.text === sql);
      expect(statement?.queryMode).toBe("extended");
    },
  );

  it("rolls back, releases the connection and rethrows when the statement fails", async () => {
    // Arrange
    const failure = new Error("boom");
    const { pool, queries, releases } = stubPool({
      failUserStatement: failure,
    });
    const postgres = createRlsPostgres(pool, claims);

    // Act
    const run = postgres.query("select bad");

    // Assert
    await expect(run).rejects.toBe(failure);
    const texts = queries.map((q) => q.text);
    expect(texts).toContain("rollback");
    expect(texts).not.toContain("commit");
    expect(texts.at(-1)).toBe("discard all");
    expect(releases).toEqual([false]);
  });

  it("does not try to clean a connection whose rollback failed", async () => {
    // Arrange
    const { pool, queries, releases } = stubPool({
      failUserStatement: new Error("boom"),
      failRollback: true,
    });
    const postgres = createRlsPostgres(pool, claims);

    // Act
    await expect(postgres.query("select bad")).rejects.toThrow("boom");

    // Assert
    expect(queries.map((q) => q.text)).not.toContain("discard all");
    expect(releases).toEqual([true]);
  });

  it("destroys the connection when the session cleanup fails", async () => {
    // Arrange
    const { pool, releases } = stubPool({ failDiscard: true });
    const postgres = createRlsPostgres(pool, claims);

    // Act
    const rows = await postgres.query("select 1");

    // Assert
    expect(rows).toEqual([{ ok: true }]);
    expect(releases).toEqual([true]);
  });

  it("destroys the connection when the rollback itself fails", async () => {
    // Arrange
    const { pool, releases } = stubPool({
      failUserStatement: new Error("boom"),
      failRollback: true,
    });
    const postgres = createRlsPostgres(pool, claims);

    // Act
    await expect(postgres.query("select bad")).rejects.toThrow("boom");

    // Assert
    expect(releases).toEqual([true]);
  });

  it("explains permission denied errors in terms of the caller's role", async () => {
    // Arrange
    const denied = Object.assign(new Error("permission denied for table x"), {
      code: "42501",
    });
    const { pool } = stubPool({ failUserStatement: denied });
    const postgres = createRlsPostgres(pool, claims);

    // Act & Assert
    await expect(postgres.query("select * from x")).rejects.toThrow(
      /grant select on <table> to authenticated/,
    );
  });

  it.each([
    ["service_role", { role: "service_role", sub: "user-1" }],
    ["anon", { role: "anon" }],
    ["a missing role", { sub: "user-1" }],
  ])("refuses %s before touching the database", (_label, badClaims) => {
    // Arrange
    const { pool, queries } = stubPool();

    // Act & Assert
    expect(() => createRlsPostgres(pool, badClaims)).toThrow(
      /Unsupported role/,
    );
    expect(queries).toHaveLength(0);
  });
});

describe("loginRoleUrl", () => {
  it("logs in as the login role on the same database, with a password derived from the postgres one", () => {
    // Arrange
    const adminUrl = new URL("postgresql://postgres:s3cr%40t@db:5432/postgres");

    // Act
    const url = loginRoleUrl(adminUrl);

    // Assert
    expect(url.username).toBe("mcp_authenticator");
    expect(url.host).toBe("db:5432");
    expect(url.pathname).toBe("/postgres");
    expect(url.password).toMatch(/^[0-9a-f]{64}$/);
    expect(loginRoleUrl(adminUrl).password).toBe(url.password);
    expect(
      loginRoleUrl(new URL("postgresql://postgres:other@db:5432/postgres"))
        .password,
    ).not.toBe(url.password);
  });

  it("keeps the project ref of a pooler user name", () => {
    // Act
    const url = loginRoleUrl(
      new URL(
        "postgresql://postgres.abcdef:pw@pooler.example.com:6543/postgres",
      ),
    );

    // Assert
    expect(url.username).toBe("mcp_authenticator.abcdef");
  });
});
