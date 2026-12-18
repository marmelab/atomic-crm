// @vitest-environment node
import { describe, it, expect } from "vitest";
import { stripComments } from "./stripComments";
import { validateReadOnly, validateWrite } from "./validateSql";

function strip(sql: string): string {
  const result = stripComments(sql);
  if ("error" in result) throw new Error(result.error);
  return result.sql;
}

describe("stripComments", () => {
  it.each([
    ["a line comment", "SELECT 1 -- note\nFROM t", "SELECT 1  \nFROM t"],
    ["a trailing line comment", "SELECT 1 -- note", "SELECT 1  "],
    [
      "a line comment ended by a carriage return",
      "SELECT 1 -- note\r, 2",
      "SELECT 1  \r, 2",
    ],
    ["a block comment", "SELECT/* note */1", "SELECT 1"],
    [
      "a nested block comment, as Postgres reads it",
      "SELECT 1 /* /* */ -- */ , 2",
      "SELECT 1   , 2",
    ],
  ])("replaces %s with a space", (_label, sql, expected) => {
    expect(strip(sql)).toBe(expected);
  });

  it.each([
    ["a string", "SELECT '-- /* x */' FROM t"],
    [
      "a string with doubled quotes",
      "SELECT 'it''s -- not /* a comment' FROM t",
    ],
    ["a quoted identifier", 'SELECT 1 AS "a--b/*c" FROM t'],
    ["an unterminated string, left for the parser", "SELECT 'abc -- def"],
    ["a string with a no-break space", "SELECT 'a\xa0-- b'"],
  ])("leaves comment markers inside %s", (_label, sql) => {
    expect(strip(sql)).toBe(sql);
  });

  it("reads a backslash in a string as a plain character, like Postgres", () => {
    expect(strip("SELECT 'a\\' , 2 --'")).toBe("SELECT 'a\\' , 2  ");
  });

  it.each([
    ["an unterminated block comment", "SELECT 1 /* note"],
    ["an unbalanced nested block comment", "SELECT 1 /* /* */ , 2"],
    ["an escape string", "SELECT E'\\'' , 2 --'"],
    ["dollar quoting", "SELECT $$ -- $$"],
    ["a parameter", "SELECT * FROM contacts WHERE id = $1"],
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
    expect(stripComments(sql)).toEqual({ error: expect.any(String) });
  });

  // Postgres nests block comments, the parser does not: unstripped, it would
  // read `SELECT 1` and pass the hidden call.
  it.each([
    [
      validateReadOnly,
      "SELECT 1 /* /* */ -- */ , set_config('request.jwt.claims', '{}', true)\n",
    ],
    [
      validateWrite,
      "INSERT INTO tasks (text) VALUES ('x') /* /* */ -- */ RETURNING set_config('request.jwt.claims', '{}', true)\n",
    ],
  ])(
    "exposes a call hidden in a nested comment to the validator (admin impersonation)",
    (validate, sql) => {
      expect(validate(strip(sql))).toMatch(
        /Function "set_config" is not allowed/,
      );
    },
  );
});
