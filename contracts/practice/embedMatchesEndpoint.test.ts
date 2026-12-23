import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

// The embed and the endpoint are one contract written in two files.
//
// The form lives in a Squarespace Code block — outside this repository,
// outside CI, and outside every test that runs here. Nothing about pasting
// it into a website notices if the field names, the endpoint path or the
// success wording change on this side.
//
// That is the exact failure this project has already paid for once: the
// Acuity webhook kept a task-type literal from before a migration split it,
// because a rule hand-copied into a second place drifted and nothing said
// so. The embed is a third place, and the only honest guard is to assert
// the two against each other.
//
// So these read both files and compare them. They are deliberately
// string-level: that is what the browser actually sends and what the
// handler actually reads.

const read = (path: string) => readFileSync(path, "utf8");

const EMBED = read("embeds/the-practice-waitlist.html");
const HANDLER = read(
  "supabase/functions/practice_waitlist/practiceWaitlistHandler.ts",
);
const CONFIG = read("supabase/config.toml");

describe("the embed posts what the handler reads", () => {
  test("the address field is named `email` on both sides", () => {
    expect(EMBED).toContain('name="email"');
    expect(EMBED).toMatch(/email:\s*email/);
    expect(HANDLER).toContain("payload.email");
  });

  test("the honeypot is named `website` on both sides", () => {
    // A renamed honeypot is the worst kind of drift: nothing breaks, and
    // the form silently stops filtering bots.
    expect(EMBED).toContain('name="website"');
    expect(HANDLER).toContain("payload.website");
  });

  test("the action the embed names is the one the handler accepts", () => {
    expect(EMBED).toMatch(/action:\s*"submit"/);
    expect(HANDLER).toMatch(/action !== "submit"/);
  });

  test("the endpoint path matches the function's own directory", () => {
    // `supabase functions deploy` serves a function at its directory name,
    // so the directory IS the path. A mismatch is a 404 that only a real
    // submission would reveal.
    expect(EMBED).toContain("/functions/v1/practice_waitlist");
  });
});

describe("what the submitter is told", () => {
  test("the embed's fallback wording is the handler's wording", () => {
    // The embed prefers the server's message and falls back to its own
    // copy. The fallback has to say the same thing, or a network hiccup
    // changes what the page promises.
    const handlerSuccess = HANDLER.match(
      /const SUCCESS_MESSAGE =\s*"([^"]+)"/,
    )?.[1];
    expect(handlerSuccess).toBe("Thanks for your interest in The Practice!");
    expect(EMBED).toContain(handlerSuccess!);
  });

  test("neither side claims somebody was added", () => {
    // Six legitimate outcomes share this sentence, two of which record
    // nothing until Leif has reviewed them. "You're on the list" would be
    // false in both.
    for (const source of [EMBED, HANDLER]) {
      expect(source).not.toMatch(/you(’|')?re on the list/i);
      expect(source).not.toMatch(/you have been added/i);
    }
  });

  test("a technical failure is not dressed up as success", () => {
    expect(HANDLER).toMatch(
      /const RETRY_MESSAGE =\s*\n?\s*"Something went wrong on our end\./,
    );
    expect(EMBED).toContain("Something went wrong on our end.");
  });
});

describe("the embed carries no credential", () => {
  test("no key, token or authorization header", () => {
    // The whole reason this endpoint is verify_jwt = false: the snippet
    // goes into a public page and into a different site builder later, and
    // a key in it would have to be rotated in both.
    expect(EMBED).not.toMatch(/apikey/i);
    expect(EMBED).not.toMatch(/authorization/i);
    expect(EMBED).not.toMatch(/Bearer\s/);
    expect(EMBED).not.toMatch(/service_role/i);
    // A Supabase JWT is three base64 segments beginning `eyJ`.
    expect(EMBED).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
  });

  test("the endpoint is declared unauthenticated on purpose", () => {
    // If this entry disappeared, Supabase's default verify_jwt = true
    // would 401 every submission before the handler ran — and the form
    // would fail for everybody while looking perfectly fine.
    expect(CONFIG).toMatch(
      /\[functions\.practice_waitlist\]\s*\nverify_jwt = false/,
    );
  });
});

describe("the endpoint cannot be told what to write", () => {
  test("only the address and a fixed source reach the database", () => {
    // Everything else a caller might send — an offer, a cohort, a status,
    // a contact — has to be ignored, because the RPC resolves The Practice
    // itself. This asserts the call site passes exactly two arguments.
    const call = HANDLER.match(
      /rpc\(\s*"join_practice_waitlist"\s*,\s*\{([^}]*)\}/s,
    )?.[1];
    expect(call).toBeDefined();
    const keys = [...call!.matchAll(/(\w+):/g)].map((m) => m[1]).sort();
    expect(keys).toEqual(["p_email", "p_source"]);
    expect(call).toContain('"public_form"');
  });

  test("the handler reaches no table directly", () => {
    // Its service role could read anything. The boundary is what this code
    // calls, and it calls two narrow RPCs and nothing else.
    expect(HANDLER).not.toMatch(/supabaseAdmin\s*\.\s*from\(/);
  });
});
