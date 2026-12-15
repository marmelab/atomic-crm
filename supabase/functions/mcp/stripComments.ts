// Postgres nests block comments and pgsql-ast-parser does not: in
// `SELECT 1 /* /* */ -- */ , set_config(...)` the parser sees `SELECT 1` and a
// comment, while Postgres runs the set_config() call. So comments are removed
// before validation, read the way Postgres reads them, and the result is both
// what gets validated and what runs. Each comment becomes a space, which is
// what Postgres makes of it.
//
// Finding comments means skipping strings and quoted identifiers exactly as
// Postgres does, so syntax that moves those boundaries and is not modeled here
// is refused rather than guessed: escape strings (E'...', where \' does not
// end the string) and dollar quoting ($$...$$, where -- and /* are text).
// Backslashes in plain strings are ordinary characters, as with Postgres'
// default standard_conforming_strings.
export function stripComments(
  sql: string,
): { sql: string } | { error: string } {
  let stripped = "";
  let i = 0;
  while (i < sql.length) {
    const char = sql[i];
    if (char === "'" || char === '"') {
      if (char === "'" && /[eE]/.test(sql[i - 1] ?? "")) {
        return {
          error:
            "Escape strings (E'...') are not supported: use a plain string.",
        };
      }
      // A doubled quote reads as closing then reopening, which covers the
      // same characters as Postgres' single string. An unterminated one is
      // left for the parser to refuse.
      const close = sql.indexOf(char, i + 1);
      const end = close < 0 ? sql.length : close + 1;
      stripped += sql.slice(i, end);
      i = end;
    } else if (sql.startsWith("/*", i)) {
      let depth = 0;
      do {
        if (sql.startsWith("/*", i)) {
          depth++;
          i += 2;
        } else if (sql.startsWith("*/", i)) {
          depth--;
          i += 2;
        } else {
          i++;
        }
      } while (depth > 0 && i < sql.length);
      if (depth > 0) return { error: "Unterminated /* comment." };
      stripped += " ";
    } else if (sql.startsWith("--", i)) {
      while (i < sql.length && sql[i] !== "\n" && sql[i] !== "\r") i++;
      stripped += " ";
    } else if (char === "$") {
      return {
        error:
          "Dollar quoting and parameters ($) are not supported: use a plain string.",
      };
    } else {
      stripped += char;
      i++;
    }
  }
  return { sql: stripped };
}
