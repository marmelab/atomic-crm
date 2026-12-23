// @vitest-environment node
import { describe, it, expect } from "vitest";
import { validateReadOnly, validateWrite } from "./validateSql";

describe("validateReadOnly", () => {
  it.each([
    ["simple SELECT", "SELECT * FROM contacts"],
    [
      "SELECT with WHERE",
      "SELECT id, name FROM contacts WHERE created_at > NOW() - INTERVAL '30 days'",
    ],
    [
      "SELECT with JOIN",
      "SELECT c.name, co.name FROM contacts c JOIN companies co ON c.company_id = co.id",
    ],
    [
      "SELECT with subquery",
      "SELECT * FROM contacts WHERE company_id IN (SELECT id FROM companies WHERE sector = 'Tech')",
    ],
    [
      "read-only CTE",
      "WITH recent AS (SELECT * FROM contacts WHERE created_at > NOW() - INTERVAL '7 days') SELECT * FROM recent",
    ],
    [
      "aggregate query",
      "SELECT COUNT(*) as total, type FROM tasks GROUP BY type",
    ],
    [
      "window function",
      "SELECT id, row_number() OVER (PARTITION BY company_id ORDER BY created_at) FROM contacts",
    ],
    ["DISTINCT ON a column", "SELECT DISTINCT ON (company_id) * FROM contacts"],
    [
      "DELETE in string literal",
      "SELECT * FROM contacts WHERE status = 'DELETE'",
    ],
    [
      "DROP in string literal",
      "SELECT * FROM logs WHERE message = 'DROP TABLE failed'",
    ],
    [
      "UPDATE in string literal",
      "SELECT * FROM contacts WHERE note = 'Please UPDATE your info'",
    ],
    ["auth schema function", "SELECT * FROM tasks WHERE sales_id = auth.uid()"],
    ["pg_catalog schema function", "SELECT pg_catalog.now()"],
    ["public schema function", "SELECT public.search_query('john')"],
    ["public schema table", "SELECT id FROM public.contacts"],
    ["pg_catalog table", "SELECT relname FROM pg_catalog.pg_class"],
    [
      "information_schema view",
      "SELECT table_name FROM information_schema.tables",
    ],
    ["= ANY (array)", "SELECT * FROM contacts WHERE id = ANY(ARRAY[1, 2])"],
    [
      "NOT EXISTS subquery",
      "SELECT * FROM contacts c WHERE NOT EXISTS (SELECT 1 FROM tasks t WHERE t.contact_id = c.id)",
    ],
    [
      "common scalar functions",
      "SELECT coalesce(name, 'n/a'), date_trunc('month', created_at) FROM deals",
    ],
    [
      "aggregate with ORDER BY and FILTER",
      "SELECT string_agg(name, ', ' ORDER BY name) FILTER (WHERE amount > 0) FROM deals",
    ],
    [
      "set-returning JSON function",
      "SELECT e->>'email' FROM contacts, jsonb_array_elements(email_jsonb) e",
    ],
    ["EXTRACT", "SELECT extract(year FROM created_at) FROM deals"],
    [
      "unqualified output column of a function in FROM",
      "SELECT c.first_name, value->>'email' FROM contacts c, jsonb_array_elements(c.email_jsonb) e",
    ],
    [
      "declared column of a function in FROM",
      "SELECT c.id, tag FROM contacts c CROSS JOIN LATERAL unnest(c.tags) AS t(tag)",
    ],
    [
      "global_search columns",
      "SELECT title, record_id FROM global_search('john') s",
    ],
  ])("allows %s", (_label, sql) => {
    expect(validateReadOnly(sql)).toBeNull();
  });

  it.each([
    ["INSERT", "INSERT INTO contacts (name) VALUES ('test')"],
    ["UPDATE", "UPDATE contacts SET name = 'test'"],
    ["DELETE", "DELETE FROM contacts WHERE id = 1"],
    [
      "writable CTE (DELETE)",
      "WITH d AS (DELETE FROM contacts RETURNING *) SELECT * FROM d",
    ],
    [
      "writable CTE (UPDATE)",
      "WITH u AS (UPDATE contacts SET name = 'x' RETURNING *) SELECT * FROM u",
    ],
    [
      "writable CTE (INSERT)",
      "WITH i AS (INSERT INTO contacts (name) VALUES ('x') RETURNING *) SELECT * FROM i",
    ],
    ["DROP TABLE", "DROP TABLE contacts"],
    ["CREATE TABLE", "CREATE TABLE evil (id int)"],
    ["ALTER TABLE", "ALTER TABLE contacts ADD COLUMN x int"],
    ["TRUNCATE", "TRUNCATE contacts"],
    ["SET", "SET LOCAL role = 'postgres'"],
    ["DO block", "DO $$ BEGIN END $$"],
    ["multi-statement (SELECT; DROP)", "SELECT 1; DROP TABLE contacts"],
    ["multi-statement (SELECT; SET)", "SELECT 1; SET LOCAL role = 'postgres'"],
    ["multi-statement (two SELECTs)", "SELECT 1; SELECT 2"],
    ["unparseable SQL", "NOT VALID SQL %%%"],
    [
      "set_config in a CTE (claims impersonation)",
      "WITH x AS (SELECT set_config('request.jwt.claims', '{\"sub\":\"other\"}', true)) SELECT * FROM x, contacts",
    ],
    [
      "set_config as a table function",
      "SELECT * FROM set_config('role', 'postgres', true)",
    ],
    [
      "schema-qualified, uppercase set_config",
      "SELECT pg_catalog.SET_CONFIG('role', 'postgres', true)",
    ],
    [
      "set_config in a subquery",
      "SELECT id FROM contacts WHERE first_name = (SELECT set_config('role', 'postgres', true))",
    ],
    [
      "set_config in DISTINCT ON (role escalation)",
      "SELECT DISTINCT ON (set_config('role', 'service_role', false)) 1",
    ],
    [
      "set_config in DISTINCT ON (claims impersonation)",
      "SELECT DISTINCT ON (set_config('request.jwt.claims', '{\"sub\":\"other\"}', true)) 1",
    ],
    [
      "set_config in OVER (PARTITION BY)",
      "SELECT count(*) OVER (PARTITION BY set_config('role', 'service_role', true)) FROM contacts",
    ],
    [
      "set_config in OVER (ORDER BY)",
      "SELECT count(*) OVER (ORDER BY set_config('role', 'service_role', true)) FROM contacts",
    ],
    [
      "http extension as a table function (SSRF)",
      "SELECT * FROM extensions.http_get('http://169.254.169.254/latest/meta-data/')",
    ],
    [
      "http extension in an expression (SSRF)",
      "SELECT extensions.http_get('http://127.0.0.1:54321/')",
    ],
    [
      "http extension POST (SSRF)",
      "SELECT content FROM extensions.http_post('http://127.0.0.1/', 'a', 'text/plain')",
    ],
    ["pg_net function (SSRF)", "SELECT net.http_get('http://127.0.0.1/')"],
    [
      "uppercase schema qualification",
      "SELECT * FROM EXTENSIONS.HTTP_GET('http://127.0.0.1/')",
    ],
    [
      "pg_net response table (SSRF read-back)",
      "SELECT status_code, content FROM net._http_response",
    ],
    [
      "pg_net table in a JOIN",
      "SELECT c.id FROM contacts c JOIN net._http_response r ON r.id = c.id",
    ],
    [
      "pg_net table in a CTE",
      "WITH r AS (SELECT content FROM net._http_response) SELECT * FROM r",
    ],
    [
      "pg_net table in a subquery",
      "SELECT (SELECT content FROM net._http_response LIMIT 1)",
    ],
    ["extension-schema type in a cast", "SELECT 'x'::extensions.citext"],
    [
      "query_to_xml executing SQL from a string (SSRF)",
      "SELECT query_to_xml('select net.http_get(''http://127.0.0.1/'')', false, true, '')",
    ],
    [
      "table_to_xml reading a blocked schema by name",
      "SELECT table_to_xml('net._http_response'::regclass, true, false, '')",
    ],
    [
      "schema_to_xml dumping a blocked schema",
      "SELECT schema_to_xml('net', true, false, '')",
    ],
    [
      "quoted, schema-qualified query_to_xmlschema",
      "SELECT pg_catalog.\"QUERY_TO_XMLSCHEMA\"('select 1', false, true, '')",
    ],
    [
      "unqualified http extension function",
      "SELECT * FROM http_get('http://127.0.0.1/')",
    ],
    [
      "ts_stat executing SQL from a string (role switch)",
      "SELECT word FROM ts_stat('select to_tsvector(set_config(''role'', ''postgres'', true))')",
    ],
    [
      "schema-qualified ts_stat (claims impersonation)",
      "SELECT word FROM pg_catalog.ts_stat('select to_tsvector(set_config(''request.jwt.claims'', ''{}'', true))')",
    ],
    [
      "ts_stat in a subquery expression",
      "SELECT id FROM contacts WHERE first_name = (SELECT word FROM ts_stat('select 1') LIMIT 1)",
    ],
    [
      "ts_rewrite executing SQL from a string",
      "SELECT ts_rewrite('a'::tsquery, 'select set_config(''role'', ''postgres'', true)')",
    ],
    ["a function that is not allowlisted", "SELECT pg_notify('x', 'y')"],
    // Postgres reads s.ts_stat as ts_stat(s) when s has no such column
    [
      "ts_stat called as a column of a function alias",
      "SELECT s.ts_stat FROM concat('select to_tsvector(set_config(''request.jwt.claims'', ''{}'', true))') s",
    ],
    [
      "ts_stat called as a column of an unaliased function",
      "SELECT concat.ts_stat FROM concat('select 1')",
    ],
    [
      "ts_stat called as a quoted column",
      "SELECT s.\"ts_stat\" FROM concat('select 1') s",
    ],
    [
      "a declared column, when qualified",
      "SELECT t.tag FROM contacts c, unnest(c.tags) AS t(tag)",
    ],
    [
      "ts_stat called next to a declared column",
      "SELECT s.ts_stat FROM concat('select 1') s(q)",
    ],
    [
      "ts_stat called on an alias of the same name",
      "SELECT ts_stat.ts_stat FROM jsonb_array_elements_text('[\"select 1\"]') ts_stat",
    ],
    [
      "ts_stat called on a joined function",
      "SELECT s.ts_stat FROM contacts c JOIN concat('select 1') s ON true",
    ],
    [
      "ts_stat called from a correlated subquery",
      "SELECT (SELECT s.ts_stat::text LIMIT 1) FROM concat('select 1') s",
    ],
    [
      "ts_stat column declared by a homonymous alias in another scope",
      "SELECT s.ts_stat FROM concat('select 1') s WHERE EXISTS (SELECT 1 FROM concat('x') s(ts_stat))",
    ],
    [
      "an alias Postgres truncates to the one of a function",
      `SELECT ${"a".repeat(64)}.ts_stat FROM concat('select 1') ${"a".repeat(63)}`,
    ],
  ])("rejects %s", (_label, sql) => {
    expect(validateReadOnly(sql)).not.toBeNull();
  });

  it("names the offending function", () => {
    expect(
      validateReadOnly("SELECT word FROM pg_catalog.ts_stat('select 1')"),
    ).toMatch(/Function "ts_stat" is not allowed/);
  });

  it("explains how to use the column of a function in FROM", () => {
    expect(
      validateReadOnly("SELECT t.tag FROM contacts c, unnest(c.tags) t"),
    ).toMatch(/"t\.tag" is not allowed: do not prefix the columns/);
  });

  it("names the offending schema-qualified reference", () => {
    expect(validateReadOnly("SELECT 'x'::extensions.citext")).toMatch(
      /"extensions\.citext" is not allowed/,
    );
    expect(validateReadOnly("SELECT * FROM net._http_response")).toMatch(
      /"net\._http_response" is not allowed/,
    );
  });
});

describe("syntax the parser reads differently than Postgres", () => {
  it.each([
    ["comment markers in a string", "SELECT 'it''s -- not /* a $1 comment'"],
    ["comment markers in a quoted identifier", 'SELECT 1 AS "a--b"'],
    ["a trailing backslash in a string", "SELECT 'a\\', 'b'"],
    ["non-ASCII text in quotes", "SELECT 'caf\xe9\xa0' AS \"pr\xe9nom\""],
    ["a typed literal ending in e", "SELECT date'2024-01-01'"],
    ["LIKE without a space", "SELECT id FROM contacts WHERE name LIKE'a%'"],
    ["a double negation", "SELECT 1 - -1"],
  ])("allows %s", (_label, sql) => {
    expect(validateReadOnly(sql)).toBeNull();
  });

  it.each([
    ["a line comment", "SELECT 1 -- note"],
    ["a block comment", "SELECT 1 /* note */"],
    [
      "a call hidden by a nested comment",
      "SELECT 1 /* /* */ -- */ , set_config('request.jwt.claims', '{}', true)",
    ],
    [
      "a call hidden by quotes in comments",
      "SELECT 1 /* ' */ , set_config('request.jwt.claims', '{}', true) /* ' */",
    ],
    [
      "a call hidden by a Unicode line separator in a comment",
      "SELECT 1 -- x\u{2028} || '\n , set_config(1) --'",
    ],
    ["an escape string", "SELECT E'\\'' , 2 --'"],
    ["dollar quoting", "SELECT $$ -- $$"],
    ["a parameter", "SELECT * FROM contacts WHERE id = $1"],
  ])("refuses %s", (_label, sql) => {
    expect(validateReadOnly(sql)).toMatch(/^Comments, escape strings/);
  });

  it.each([
    [
      "a Unicode-escaped identifier",
      "SELECT U&\"\\0073\".ts_stat FROM concat('select 1') s",
    ],
    ["a Unicode-escaped string", "SELECT u&'\\0061'"],
    [
      "a no-break space outside quotes",
      "SELECT \"as\xa0s\".ts_stat FROM concat('select 1') AS\xa0s",
    ],
  ])("refuses %s", (_label, sql) => {
    expect(validateReadOnly(sql)).toMatch(/^Unicode escapes/);
  });

  it("refuses a call hidden by a nested comment in a write", () => {
    expect(
      validateWrite(
        "INSERT INTO tasks (text) VALUES ('x') /* /* */ -- */ RETURNING set_config('request.jwt.claims', '{}', true)",
      ),
    ).toMatch(/^Comments, escape strings/);
  });
});

describe("validateWrite", () => {
  it.each([
    [
      "INSERT",
      "INSERT INTO contacts (first_name, last_name) VALUES ('John', 'Doe')",
    ],
    ["UPDATE", "UPDATE contacts SET name = 'test' WHERE id = 1"],
    ["DELETE", "DELETE FROM contacts WHERE id = 1"],
    [
      "INSERT with RETURNING",
      "INSERT INTO contacts (name) VALUES ('test') RETURNING id",
    ],
    [
      "UPDATE with subquery",
      "UPDATE contacts SET company_id = (SELECT id FROM companies WHERE name = 'Acme') WHERE id = 1",
    ],
    [
      "writable CTE with INSERT",
      "WITH d AS (DELETE FROM old_contacts RETURNING *) INSERT INTO archive SELECT * FROM d",
    ],
    [
      "UPDATE scoped to the caller",
      "UPDATE tasks SET done_date = now() WHERE id = 1 AND sales_id = auth.uid()",
    ],
    [
      "INSERT into a public-qualified table",
      "INSERT INTO public.tasks (text) VALUES ('x')",
    ],
  ])("allows %s", (_label, sql) => {
    expect(validateWrite(sql)).toBeNull();
  });

  it.each([
    ["standalone SELECT", "SELECT * FROM contacts"],
    ["DROP TABLE", "DROP TABLE contacts"],
    ["CREATE TABLE", "CREATE TABLE evil (id int)"],
    ["TRUNCATE", "TRUNCATE contacts"],
    ["SET", "SET LOCAL role = 'postgres'"],
    [
      "multi-statement (DELETE; DROP)",
      "DELETE FROM contacts; DROP TABLE contacts",
    ],
    [
      "multi-statement (DELETE; SET)",
      "DELETE FROM contacts; SET LOCAL role = 'postgres'",
    ],
    ["unparseable SQL", "NOT VALID SQL %%%"],
    [
      "set_config in an upsert (admin impersonation)",
      "INSERT INTO configuration (id, config) VALUES (1, to_jsonb(set_config('request.jwt.claims', '{\"sub\":\"admin-id\"}', true))) ON CONFLICT (id) DO UPDATE SET config = '{}' RETURNING id",
    ],
    [
      "set_config in an UPDATE",
      "UPDATE tasks SET text = set_config('role', 'postgres', true) WHERE id = 1",
    ],
    [
      "set_config in the DISTINCT ON of an INSERT ... SELECT",
      "INSERT INTO contacts (first_name) SELECT DISTINCT ON (set_config('role', 'service_role', true)) 'x'",
    ],
    [
      "http extension in an UPDATE (SSRF)",
      "UPDATE tasks SET text = (SELECT content FROM extensions.http_get('http://127.0.0.1/')) WHERE id = 1",
    ],
    [
      "pg_net in an INSERT ... SELECT (SSRF)",
      "INSERT INTO tasks (text) SELECT net.http_get('http://127.0.0.1/')::text",
    ],
    [
      "direct INSERT into the pg_net request queue (SSRF)",
      "INSERT INTO net.http_request_queue (method, url, headers, timeout_milliseconds) VALUES ('GET', 'http://169.254.169.254/latest/meta-data/', '{}', 5000)",
    ],
    [
      "writable CTE into the pg_net request queue (SSRF)",
      "WITH q AS (INSERT INTO net.http_request_queue (method, url, headers, timeout_milliseconds) VALUES ('GET', 'http://127.0.0.1/', '{}', 5000) RETURNING id) INSERT INTO tasks (text) SELECT id::text FROM q",
    ],
    [
      "UPDATE on a pg_net table",
      "UPDATE net.http_request_queue SET url = 'http://127.0.0.1/' WHERE id = 1",
    ],
    ["DELETE on a pg_net table", "DELETE FROM net._http_response WHERE id = 1"],
    [
      "query_to_xml enqueueing a pg_net request from an INSERT (SSRF)",
      "INSERT INTO tasks (text) SELECT query_to_xml('select net.http_get(''http://127.0.0.1/'')', false, true, '')::text",
    ],
    [
      "ts_stat forging the claims in an INSERT ... SELECT (admin impersonation)",
      "INSERT INTO tasks (text) SELECT word FROM ts_stat('select to_tsvector(set_config(''request.jwt.claims'', ''{}'', true))')",
    ],
    [
      "ts_stat called as a column in an upsert (admin impersonation)",
      "INSERT INTO configuration (id, config) VALUES (1, to_jsonb((SELECT s.ts_stat::text FROM concat('select to_tsvector(set_config(''request.jwt.claims'', ''{}'', true))') s LIMIT 1))) ON CONFLICT (id) DO UPDATE SET config = '{}' RETURNING id",
    ],
    [
      "ts_stat called as a column in an UPDATE ... FROM",
      "UPDATE tasks SET text = s.ts_stat::text FROM concat('select 1') s WHERE id = 1",
    ],
  ])("rejects %s", (_label, sql) => {
    expect(validateWrite(sql)).not.toBeNull();
  });
});
