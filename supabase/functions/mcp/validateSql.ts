import { randomUUID } from "node:crypto";
import {
  parse,
  toSql,
  type Expr,
  type Statement,
} from "npm:pgsql-ast-parser@^12";

// A valid statement comes back as the SQL to run, regenerated from the AST
// the checks walked, never as the caller's text: pgsql-ast-parser and
// Postgres do not lex everything alike. Postgres nests block comments, so in
// `SELECT 1 /* /* */ -- */ , set_config(...)` the call is a comment to the
// parser and code to Postgres. Whatever the parser did not see is not in the
// regenerated SQL.
export type ValidationResult = { sql: string } | { error: string };

const ALLOWED_READ_TYPES = new Set(["select", "with"]);
const ALLOWED_WRITE_TYPES = new Set(["insert", "update", "delete", "with"]);

// Only these functions may be called. RLS reads the caller's identity from
// the request.jwt.claims setting, which any role can rewrite: a query that
// reaches set_config() acts as another user. Some functions execute SQL or
// resolve object names passed as a TEXT argument (ts_stat, ts_rewrite, the
// *_to_xml family): the SQL inside the string is invisible to the AST walk
// below, so it could call set_config() or reach the `net` and `extensions`
// objects the schema allowlist refuses. They live in pg_catalog with a PUBLIC
// grant that migrations cannot revoke (owned by supabase_admin), and that set
// is open-ended, so a denylist always misses one: unknown functions are
// refused. Only add a function that neither executes text as SQL nor changes
// a setting. The parser lowercases unquoted names; ANY, ALL, SOME and EXISTS
// come out as calls too.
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
  // Aggregates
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
  // Window functions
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
  // Strings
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
  // Dates and times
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
  // Numbers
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
  // JSON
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
  // Arrays and sets
  "array_length",
  "cardinality",
  "unnest",
  "array_append",
  "array_prepend",
  "array_remove",
  "array_cat",
  "array_position",
  "generate_series",
  // Full-text search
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
// so an unqualified `http_request_queue` does not resolve at all (and an
// unqualified `http_get(...)` is not on the function allowlist either). The
// layers back each other up.
const ALLOWED_SCHEMAS = new Set([
  "public",
  "pg_catalog",
  "auth",
  "information_schema",
]);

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
  // No lowercasing: a quoted mixed-case name is not on the list, so it fails
  // closed.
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

function parseSingleStatement(
  sql: string,
): { stmts: Statement[] } | { error: string } {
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

const QUANTIFIERS = new Set(["any", "some", "all"]);
const SUBQUERY_TYPES = new Set([
  "select",
  "union",
  "union all",
  "values",
  "with",
  "with recursive",
]);

// The parser represents ANY, SOME and ALL as calls, and toSql prints them as
// quoted function names around a parenthesized argument, `"any" ((SELECT
// ...))`, which Postgres reads as a call to a function that does not exist.
// Each one is swapped for a column reference with a random name, printed as
// `ANY (<argument>)`, and put back where that name lands in the output. The
// caller's text cannot contain the random name, so nothing else is replaced.
function printWithQuantifiers(node: Statement | Expr, isStatement: boolean) {
  const placeholder = `q${randomUUID().replaceAll("-", "")}_`;
  const quantified: string[] = [];
  const swap = (child: unknown): unknown => {
    if (Array.isArray(child)) return child.map(swap);
    if (typeof child !== "object" || child === null) return child;
    if (
      isFunctionCallNode(child) &&
      QUANTIFIERS.has(child.function.name) &&
      !(child.function as { schema?: string }).schema
    ) {
      const [argument] = (child as unknown as { args: (Statement | Expr)[] })
        .args;
      const printed = printWithQuantifiers(
        argument,
        SUBQUERY_TYPES.has(argument.type),
      );
      quantified.push(`${child.function.name.toUpperCase()} (${printed})`);
      return { type: "ref", name: `${placeholder}${quantified.length - 1}` };
    }
    return Object.fromEntries(
      Object.entries(child).map(([key, value]) => [key, swap(value)]),
    );
  };
  const swapped = swap(node);
  const printed = isStatement
    ? toSql.statement(swapped as Statement)
    : toSql.expr(swapped as Expr);
  return printed.replace(
    new RegExp(`\\b${placeholder}(\\d+)\\b`, "g"),
    (_match, index: string) => quantified[Number(index)],
  );
}

function checkReferences(stmts: Statement[]): ValidationResult {
  const error = findForbiddenReference(stmts);
  if (error) return { error };
  try {
    return { sql: printWithQuantifiers(stmts[0], true) };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { error: `Unsupported SQL: ${message}` };
  }
}

export function validateReadOnly(sql: string): ValidationResult {
  const parsed = parseSingleStatement(sql);
  if ("error" in parsed) return parsed;
  for (const type of collectStatementTypes(parsed.stmts)) {
    if (!ALLOWED_READ_TYPES.has(type)) {
      return {
        error: `Statement type "${type}" is not allowed in read-only queries. Use the mutate tool for data modifications.`,
      };
    }
  }
  return checkReferences(parsed.stmts);
}

export function validateWrite(sql: string): ValidationResult {
  const parsed = parseSingleStatement(sql);
  if ("error" in parsed) return parsed;
  for (const type of collectStatementTypes(parsed.stmts)) {
    if (!ALLOWED_WRITE_TYPES.has(type)) {
      return {
        error: `Statement type "${type}" is not allowed. Only INSERT, UPDATE, and DELETE statements are supported.`,
      };
    }
  }
  return checkReferences(parsed.stmts);
}
