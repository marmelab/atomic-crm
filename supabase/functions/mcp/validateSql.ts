import { parse, type Statement } from "npm:pgsql-ast-parser@^12";

const ALLOWED_READ_TYPES = new Set(["select", "with"]);
const ALLOWED_WRITE_TYPES = new Set(["insert", "update", "delete", "with"]);

// Only these functions may be called. set_config() can rewrite the
// request.jwt.claims setting RLS reads, and some pg_catalog functions run SQL
// passed as text (ts_stat, ts_rewrite, the *_to_xml family), out of the AST
// walk's sight. Their PUBLIC grant cannot be revoked by a migration (owned by
// supabase_admin), and a denylist always misses one. Only add a function that
// neither runs text as SQL nor changes a setting. The parser lowercases
// unquoted names.
const ALLOWED_FUNCTIONS = new Set([
  // Expressions the parser represents as calls
  "any",
  "all",
  "some",
  "exists",
  "coalesce",
  "nullif",
  "greatest",
  "least",
  "count",
  "sum",
  "avg",
  "min",
  "max",
  "array_agg",
  "string_agg",
  "json_agg",
  "jsonb_agg",
  "json_object_agg",
  "jsonb_object_agg",
  "bool_and",
  "bool_or",
  "every",
  "percentile_cont",
  "percentile_disc",
  "mode",
  "stddev",
  "variance",
  "row_number",
  "rank",
  "dense_rank",
  "percent_rank",
  "cume_dist",
  "ntile",
  "lag",
  "lead",
  "first_value",
  "last_value",
  "nth_value",
  "lower",
  "upper",
  "initcap",
  "length",
  "char_length",
  "trim",
  "btrim",
  "ltrim",
  "rtrim",
  "lpad",
  "rpad",
  "substr",
  "substring",
  "left",
  "right",
  "strpos",
  "replace",
  "concat",
  "concat_ws",
  "split_part",
  "string_to_array",
  "array_to_string",
  "regexp_replace",
  "regexp_match",
  "regexp_matches",
  "regexp_split_to_array",
  "regexp_split_to_table",
  "starts_with",
  "reverse",
  "repeat",
  "translate",
  "md5",
  "format",
  "now",
  "date_trunc",
  "date_part",
  "age",
  "make_date",
  "make_interval",
  "to_char",
  "to_date",
  "to_timestamp",
  "to_number",
  "timezone",
  "abs",
  "round",
  "ceil",
  "ceiling",
  "floor",
  "trunc",
  "mod",
  "power",
  "sqrt",
  "sign",
  "div",
  "to_json",
  "to_jsonb",
  "row_to_json",
  "json_build_object",
  "jsonb_build_object",
  "json_build_array",
  "jsonb_build_array",
  "json_array_elements",
  "jsonb_array_elements",
  "json_array_elements_text",
  "jsonb_array_elements_text",
  "json_array_length",
  "jsonb_array_length",
  "jsonb_each",
  "jsonb_each_text",
  "jsonb_object_keys",
  "jsonb_extract_path_text",
  "jsonb_typeof",
  "jsonb_set",
  "jsonb_strip_nulls",
  "array_length",
  "cardinality",
  "unnest",
  "array_append",
  "array_prepend",
  "array_remove",
  "array_cat",
  "array_position",
  "generate_series",
  "to_tsvector",
  "to_tsquery",
  "plainto_tsquery",
  "websearch_to_tsquery",
  "ts_rank",
  // auth.uid() and the CRM search functions (security invoker, no dynamic SQL)
  "uid",
  "search_query",
  "search_unaccent",
  "global_search",
]);

// Schema-qualified references (tables, functions, types...) may only target
// these schemas. `extensions` (http extension) and `net` (pg_net) hold the
// functions AND the queue tables that make the database issue HTTP requests,
// which turns the SQL tools into an SSRF primitive; their grants cannot be
// revoked from a migration (they are owned by supabase_admin), so the endpoint
// has to refuse them itself. Unqualified table names are left to Postgres: the
// transaction wrapper sets search_path to `public` (pg_catalog is implicit),
// so an unqualified `http_request_queue` does not resolve at all.
const ALLOWED_SCHEMAS = new Set([
  "public",
  "pg_catalog",
  "auth",
  "information_schema",
]);

// Columns that functions usable in FROM return under a name of their own
// (jsonb_each, jsonb_array_elements, WITH ORDINALITY, global_search). None may
// be the name of a function that runs text as SQL.
const FUNCTION_OUTPUT_COLUMNS = new Set([
  "*",
  "key",
  "value",
  "ordinality",
  "resource",
  "record_id",
  "title",
  "subtitle",
  "contact_id",
  "deal_id",
  "date",
  "content",
]);

// Postgres truncates longer identifiers, so two names that differ here could be
// the same one there.
const MAX_IDENTIFIER_BYTES = 63;

interface QualifiedName {
  schema?: string;
  name: string;
}

// pgsql-ast-parser gives every named reference (table, function, type, column
// qualifier) the same { schema?, name } shape, so one predicate covers them.
function isQualifiedName(node: object): node is QualifiedName {
  const candidate = node as { schema?: unknown; name?: unknown };
  return (
    typeof candidate.schema === "string" && typeof candidate.name === "string"
  );
}

function isFunctionCallNode(
  node: object,
): node is { type: "call"; function: { name: string } } {
  const candidate = node as { type?: unknown; function?: unknown };
  return (
    candidate.type === "call" &&
    typeof candidate.function === "object" &&
    candidate.function !== null &&
    typeof (candidate.function as { name?: unknown }).name === "string"
  );
}

// Walk the raw AST rather than pgsql-ast-parser's astVisitor: the visitor only
// reaches the fields its default mapper enumerates, and it skips the
// expression lists of `DISTINCT ON (...)` and `OVER (...)`, which was enough
// to smuggle a set_config() call past the previous version of this check.
// Descending into every object and array reaches a node wherever it sits.
function findForbiddenReference(node: unknown): string | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findForbiddenReference(child);
      if (found) return found;
    }
    return null;
  }
  if (typeof node !== "object" || node === null) return null;
  // No lowercasing: a quoted mixed-case name is refused.
  if (isFunctionCallNode(node) && !ALLOWED_FUNCTIONS.has(node.function.name)) {
    return `Function "${node.function.name}" is not allowed.`;
  }
  if (
    isQualifiedName(node) &&
    !ALLOWED_SCHEMAS.has(node.schema.toLowerCase())
  ) {
    return `Reference to "${node.schema}.${node.name}" is not allowed: only objects from the ${[...ALLOWED_SCHEMAS].join(", ")} schemas can be used.`;
  }
  for (const child of Object.values(node)) {
    const found = findForbiddenReference(child);
    if (found) return found;
  }
  return null;
}

function* walk(node: unknown): Generator<object> {
  if (typeof node !== "object" || node === null) return;
  yield node;
  for (const child of Object.values(node)) yield* walk(child);
}

interface FromCall {
  function: { name: string };
  alias?: { name: string; columns?: { name: string }[] };
}

function getFromCalls(node: object): FromCall[] {
  const { from } = node as { from?: unknown };
  return [from]
    .flat()
    .filter(
      (item): item is FromCall & { type: "call" } =>
        typeof item === "object" && item !== null && isFunctionCallNode(item),
    );
}

// Postgres also calls a function through column syntax: in
// `SELECT s.ts_stat FROM concat('select ...') s`, s has no ts_stat column, so
// it runs ts_stat(s). The AST only shows a column, so a column of a function in
// FROM must be a known output or declared in its alias. Scopes are ignored:
// every function sharing the alias has to declare the column.
function findFunctionAttribute(stmts: Statement[]): string | null {
  const nodes = [...walk(stmts)];
  const fromCalls = nodes.flatMap(getFromCalls);
  for (const node of nodes) {
    const { type, name, table } = node as {
      type?: unknown;
      name?: unknown;
      table?: { name: string };
    };
    if (typeof name !== "string") continue;
    if (new TextEncoder().encode(name).length > MAX_IDENTIFIER_BYTES) {
      return `Identifier "${name}" is too long: the limit is ${MAX_IDENTIFIER_BYTES} bytes.`;
    }
    if (type !== "ref" || !table || FUNCTION_OUTPUT_COLUMNS.has(name)) continue;
    const isUndeclared = fromCalls.some(
      (call) =>
        (call.alias ?? call.function).name === table.name &&
        !call.alias?.columns?.some((column) => column.name === name),
    );
    if (isUndeclared) {
      return `"${table.name}.${name}" is not allowed: declare the columns of a function used in FROM, e.g. "unnest(tags) AS t(tag)", then use "t.tag".`;
    }
  }
  return null;
}

function findForbidden(stmts: Statement[]): string | null {
  return findForbiddenReference(stmts) ?? findFunctionAttribute(stmts);
}

// Collect all statement types found in a parsed AST, including inner
// statements in WITH (CTE) bindings which can contain writable DML.
function collectStatementTypes(stmts: Statement[]): Set<string> {
  const types = new Set<string>();
  for (const stmt of stmts) {
    types.add(stmt.type);
    if (stmt.type === "with" && "bind" in stmt && Array.isArray(stmt.bind)) {
      for (const cte of stmt.bind) {
        if (cte.statement?.type) {
          types.add(cte.statement.type);
        }
      }
    }
  }
  return types;
}

// Postgres and pgsql-ast-parser disagree on where some comments end, so a call
// can hide in one: the parser reads `SELECT 1 /* /* */ -- */ , set_config(...)`
// as `SELECT 1`. Comments are refused rather than interpreted. Quoted text is
// blanked first, as it may contain comment markers; E'...' and $$...$$ are
// refused because their quotes do not end where this regex thinks they do.
function findAmbiguousSyntax(sql: string): string | null {
  const withoutQuoted = sql.replace(/'[^']*'|"[^"]*"/g, "''");
  if (/--|\/\*|\$|(?<![a-z_])e'/i.test(withoutQuoted)) {
    return "Comments, escape strings (E'...') and $ are not supported.";
  }
  // The parser would read another identifier than Postgres does: U&"\0073" is
  // s, and a no-break space is a letter for Postgres.
  if (/u&'|[^\t-~]/i.test(withoutQuoted)) {
    return "Unicode escapes (U&) and unquoted non-ASCII characters are not supported.";
  }
  return null;
}

function parseSingleStatement(
  sql: string,
): { stmts: Statement[] } | { error: string } {
  const ambiguity = findAmbiguousSyntax(sql);
  if (ambiguity) return { error: ambiguity };
  let stmts: Statement[];
  try {
    stmts = parse(sql);
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    // pgsql-ast-parser appends a parse-table dump that is useless to the
    // LLM and consumes many tokens; keep the diagnostic prefix only.
    const message = raw.split("Here is the state of my parse table")[0].trim();
    return { error: `Failed to parse SQL: ${message}` };
  }
  if (stmts.length === 0) {
    return { error: "Empty query." };
  }
  if (stmts.length > 1) {
    return { error: "Only a single statement is allowed." };
  }
  return { stmts };
}

export function validateReadOnly(sql: string): string | null {
  const parsed = parseSingleStatement(sql);
  if ("error" in parsed) return parsed.error;
  for (const type of collectStatementTypes(parsed.stmts)) {
    if (!ALLOWED_READ_TYPES.has(type)) {
      return `Statement type "${type}" is not allowed in read-only queries. Use the mutate tool for data modifications.`;
    }
  }
  return findForbidden(parsed.stmts);
}

export function validateWrite(sql: string): string | null {
  const parsed = parseSingleStatement(sql);
  if ("error" in parsed) return parsed.error;
  for (const type of collectStatementTypes(parsed.stmts)) {
    if (!ALLOWED_WRITE_TYPES.has(type)) {
      return `Statement type "${type}" is not allowed. Only INSERT, UPDATE, and DELETE statements are supported.`;
    }
  }
  return findForbidden(parsed.stmts);
}
