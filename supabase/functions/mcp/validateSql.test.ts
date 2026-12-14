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
    [
      "DROP in block comment",
      "SELECT /* DROP TABLE contacts */ * FROM contacts",
    ],
    ["DROP in line comment", "SELECT * FROM contacts -- DROP TABLE contacts"],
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
  ])("allows %s", (_label, sql) => {
    expect(validateReadOnly(sql)).toEqual({ sql: expect.any(String) });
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
    [
      // toSql prints an EXTRACT field as is: the quoted identifier becomes SQL
      "an EXTRACT field printed as a set_config call (admin impersonation)",
      `SELECT extract("EPOCH FROM NOW()), SET_CONFIG('REQUEST.JWT.CLAIMS', '{}', TRUE), EXTRACT(EPOCH" FROM now())`,
    ],
    [
      "an EXTRACT field printed as an extensions.http_get call (SSRF)",
      `SELECT extract("EPOCH FROM NOW()), (SELECT CONTENT FROM EXTENSIONS.HTTP_GET(LOWER('HTTP://127.0.0.1/'))), EXTRACT(EPOCH" FROM now())`,
    ],
    [
      "an EXTRACT field printed as a comment",
      `SELECT extract("EPOCH FROM NOW()) --" FROM now())`,
    ],
  ])("rejects %s", (_label, sql) => {
    expect(validateReadOnly(sql)).toEqual({ error: expect.any(String) });
  });

  it("names the offending function", () => {
    expect(
      validateReadOnly("SELECT word FROM pg_catalog.ts_stat('select 1')"),
    ).toEqual({
      error: expect.stringMatching(/Function "ts_stat" is not allowed/),
    });
  });

  it("names the offending schema-qualified reference", () => {
    expect(validateReadOnly("SELECT 'x'::extensions.citext")).toEqual({
      error: expect.stringMatching(/"extensions\.citext" is not allowed/),
    });
    expect(validateReadOnly("SELECT * FROM net._http_response")).toEqual({
      error: expect.stringMatching(/"net\._http_response" is not allowed/),
    });
  });

  it("returns SQL without a call the parser took for a comment (admin impersonation)", () => {
    // Postgres nests block comments and reads `SELECT 1 , set_config(...)`;
    // the parser reads `SELECT 1` and a line comment.
    const result = validateReadOnly(
      "SELECT 1 /* /* */ -- */ , set_config('request.jwt.claims', '{}', true)\n",
    );

    expect(result).toEqual({ sql: expect.not.stringContaining("set_config") });
  });

  it("returns ANY and ALL as quantifiers over their subquery or array, not as function calls", () => {
    const result = validateReadOnly(
      "SELECT id FROM contacts WHERE id = ANY(SELECT contact_id FROM tasks WHERE id <> ALL(ARRAY[1]))",
    );

    expect(result).toEqual({
      sql: expect.stringMatching(/= ANY \(SELECT contact_id .*ALL \(\(ARRAY/),
    });
    expect(result).toEqual({ sql: expect.not.stringMatching(/"(any|all)"/) });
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
    expect(validateWrite(sql)).toEqual({ sql: expect.any(String) });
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
      "an EXTRACT field printed as a set_config call (admin impersonation)",
      `INSERT INTO tasks (text) SELECT extract("EPOCH FROM NOW()), SET_CONFIG('REQUEST.JWT.CLAIMS', '{}', TRUE), EXTRACT(EPOCH" FROM now())`,
    ],
  ])("rejects %s", (_label, sql) => {
    expect(validateWrite(sql)).toEqual({ error: expect.any(String) });
  });

  it("returns SQL without a call the parser took for a comment (admin impersonation)", () => {
    const result = validateWrite(
      "INSERT INTO tasks (text) VALUES ('x') /* /* */ -- */ RETURNING set_config('request.jwt.claims', '{}', true)\n",
    );

    expect(result).toEqual({ sql: expect.not.stringContaining("set_config") });
  });
});
