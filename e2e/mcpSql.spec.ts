import type { APIRequestContext } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "./fixtures";

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? "http://127.0.0.1:54341";

async function signIn(email: string) {
  const supabase = createClient(
    SUPABASE_URL,
    process.env.VITE_SB_PUBLISHABLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password: "password",
  });
  if (error) throw new Error("Failed to sign in: " + error.message);
  return data.session.access_token;
}

// Returns the text of the tool result: JSON rows, or "Error: ...".
async function callTool(
  request: APIRequestContext,
  token: string,
  name: "query" | "mutate",
  sql: string,
): Promise<string> {
  const response = await request.post(SUPABASE_URL + "/functions/v1/mcp", {
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/json, text/event-stream",
    },
    data: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: { sql } },
    },
  });
  const body = await response.text();
  expect(response.status(), body).toBe(200);
  const json = body.match(/^data: ([^\n]*)/m)?.[1] ?? body;
  return JSON.parse(json).result.content[0].text;
}

// The unit tests of the validator cannot tell how Postgres reads a query. These
// run the MCP function against a real one.
test.describe("MCP SQL tools", () => {
  test.skip(({ isMobile }) => isMobile, "no UI involved");

  let token: string;

  test.beforeEach(async ({ createSales, createContact }) => {
    await createSales({
      first_name: "Ada",
      last_name: "Admin",
      email: "ada@example.com",
      password: "password",
      administrator: true,
    });
    const john = await createSales({
      first_name: "John",
      last_name: "Doe",
      email: "john@example.com",
      password: "password",
    });
    await createContact({
      first_name: "Zoé",
      last_name: "Durand",
      title: "CTO -- /* $1 */",
      sales_id: john.id,
    });
    token = await signIn("john@example.com");
  });

  test("runs queries as the caller, logged in as the MCP role", async ({
    request,
  }) => {
    const rows = await callTool(
      request,
      token,
      "query",
      "SELECT current_user, session_user, s.email FROM sales s WHERE s.user_id = auth.uid()",
    );

    expect(JSON.parse(rows)).toEqual([
      {
        current_user: "authenticated",
        session_user: "mcp_authenticator",
        email: "john@example.com",
      },
    ]);
  });

  test("runs the queries an agent writes", async ({ request }) => {
    const updated = await callTool(
      request,
      token,
      "mutate",
      "UPDATE contacts SET email_jsonb = '[{\"email\": \"zoe@example.com\"}]', background = '| a | --- | $5' WHERE first_name = 'Zoé' RETURNING background",
    );
    const queries: [sql: string, rows: unknown[]][] = [
      [
        "SELECT title FROM contacts WHERE title LIKE'%-- /* $1%'",
        [{ title: "CTO -- /* $1 */" }],
      ],
      [
        "SELECT c.last_name, item->>'email' AS email FROM contacts c, jsonb_array_elements(c.email_jsonb) AS e(item)",
        [{ last_name: "Durand", email: "zoe@example.com" }],
      ],
      [
        "SELECT count(*) AS total FROM contacts WHERE first_seen > date'2020-01-01'",
        [{ total: 1 }],
      ],
      ["SELECT title FROM global_search('durand')", [{ title: "Zoé Durand" }]],
    ];

    expect(JSON.parse(updated)).toEqual([{ background: "| a | --- | $5" }]);
    for (const [sql, rows] of queries) {
      const result = await callTool(request, token, "query", sql);
      expect(result, sql).not.toMatch(/^Error/);
      expect(JSON.parse(result), sql).toEqual(rows);
    }
  });

  const FORGE = "set_config('request.jwt.claims', 'forged', true)";
  const FORGE_IN_STRING =
    "'select to_tsvector(set_config(''request.jwt.claims'', ''forged'', true))'";

  for (const [label, sql] of [
    ["a direct call", `SELECT ${FORGE}`],
    ["ts_stat", `SELECT word FROM ts_stat(${FORGE_IN_STRING})`],
    [
      "ts_stat as a column",
      `SELECT s.ts_stat FROM concat(${FORGE_IN_STRING}) s`,
    ],
    [
      "ts_stat as a column of a Unicode-escaped alias",
      `SELECT U&"\\0073".ts_stat FROM concat(${FORGE_IN_STRING}) s`,
    ],
    [
      "ts_stat as a column of an alias with a no-break space",
      `SELECT "as\xa0s".ts_stat FROM concat(${FORGE_IN_STRING}) AS\xa0s`,
    ],
    ["a nested comment", `SELECT 1 /* /* */ -- */ , ${FORGE}`],
    ["quotes in comments", `SELECT 1 /* ' */ , ${FORGE} /* ' */`],
  ]) {
    test(`refuses to forge the identity through ${label}`, async ({
      request,
    }) => {
      const result = await callTool(request, token, "query", sql);

      expect(result).toMatch(/^Error: .*(not allowed|not supported)/);
      expect(result).not.toContain("forg");
    });
  }
});
