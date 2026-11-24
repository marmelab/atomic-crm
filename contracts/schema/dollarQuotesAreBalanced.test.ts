// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// EVERY FUNCTION BODY IS CLOSED BY THE DELIMITER THAT OPENED IT.
//
// `02_functions.sql` is the declarative source `npx supabase db diff` reads.
// A function opened with `AS $$` and closed with `$;` -- or opened with `AS $`
// at all -- makes the whole file unparseable, and nothing notices: the clean
// room builds from supabase/migrations/, the browser suite never reads this
// file, and `db diff` is only run by hand.
//
// It has happened twice, both times the same way. A sync script replaced a
// function body with String.prototype.replace(), where `$$` in the
// REPLACEMENT means a literal `$` -- so `AS $$` silently became `AS $` and
// `$$;` became `$;`. handle_deal_waitlist_sync carried it for a whole slice
// before this test existed.

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const SCHEMAS = path.join(REPO_ROOT, "supabase/schemas");

const schemaFiles = readdirSync(SCHEMAS).filter((name) =>
  name.endsWith(".sql"),
);

describe("the declarative schema's dollar quoting", () => {
  it("has schema files to check", () => {
    expect(schemaFiles.length).toBeGreaterThan(0);
  });

  it.each(schemaFiles)("%s opens no body with a bare $", (file) => {
    const lines = readFileSync(path.join(SCHEMAS, file), "utf8").split("\n");
    // `AS $` followed by end-of-line is never valid: a dollar-quote tag is
    // either $$ or $name$.
    const offenders = lines
      .map((line, i) => ({ line, n: i + 1 }))
      .filter(({ line }) => /^\s*AS \$\s*$/i.test(line));
    expect(
      offenders.map((o) => `${file}:${o.n}`),
      "a function body opened with a bare $",
    ).toEqual([]);
  });

  it.each(schemaFiles)("%s closes no body with a bare $;", (file) => {
    const lines = readFileSync(path.join(SCHEMAS, file), "utf8").split("\n");
    const offenders = lines
      .map((line, i) => ({ line, n: i + 1 }))
      .filter(({ line }) => /^\$;\s*$/.test(line));
    expect(
      offenders.map((o) => `${file}:${o.n}`),
      "a function body closed with a bare $;",
    ).toEqual([]);
  });

  it.each(schemaFiles)("%s balances every $$ and $fn$ pair", (file) => {
    const text = readFileSync(path.join(SCHEMAS, file), "utf8");
    // Count tags rather than parse SQL: each body contributes exactly two of
    // its own delimiter, so every tag must appear an even number of times.
    for (const tag of ["$$", "$fn$", "$function$", "$_$"]) {
      const count = text.split(tag).length - 1;
      expect(count % 2, `${file}: odd number of ${tag} (${count})`).toBe(0);
    }
  });
});
