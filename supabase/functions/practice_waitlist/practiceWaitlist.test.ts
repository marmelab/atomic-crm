// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// One recorded call per RPC, so a test can assert both what the endpoint
// ANSWERED and what it actually asked the database to do — the second
// being the half that keeps a public form from growing reach.
const rpcCalls = vi.hoisted(() => ({
  current: [] as { name: string; args: Record<string, unknown> }[],
  // Keyed by rpc name. A test sets only what it cares about.
  replies: {} as Record<string, { data: unknown; error: unknown }>,
}));

vi.mock("../_shared/supabaseAdmin.ts", () => ({
  supabaseAdmin: {
    rpc: (name: string, args: Record<string, unknown>) => {
      rpcCalls.current.push({ name, args });
      return Promise.resolve(
        rpcCalls.replies[name] ?? { data: null, error: null },
      );
    },
    from: () => {
      throw new Error(
        "practice_waitlist must not touch a table directly — it calls one RPC",
      );
    },
  },
}));

import { handler, serveHandler } from "./practiceWaitlistHandler";

const SUCCESS = "Thanks for your interest in The Practice!";
const RETRY = "Something went wrong on our end. Please try again in a moment.";

// Every ordinary request carries a client address, because behind
// Supabase's edge one always does. The limiter fails CLOSED without it,
// so a test that omits it is testing that failure rather than whatever it
// meant to — the no-address case has its own test below.
const post = (body: unknown, headers?: Record<string, string>) =>
  handler(
    new Request("https://example.test/functions/v1/practice_waitlist", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(headers ?? { "x-forwarded-for": "203.0.113.9" }),
      },
      body: JSON.stringify(body),
    }),
  );

const signupReply = (status: string) => {
  rpcCalls.replies["join_practice_waitlist"] = {
    data: { status },
    error: null,
  };
};

const signupCall = () =>
  rpcCalls.current.find((call) => call.name === "join_practice_waitlist");

beforeEach(() => {
  rpcCalls.current = [];
  rpcCalls.replies = {};
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("what a submitter is told", () => {
  it.each([
    "joined",
    "already-waiting",
    "already-converted",
    "previously-removed",
    "ambiguous",
    "do-not-engage",
  ])("answers %s with the same undifferentiated thanks", async (status) => {
    // A form that distinguishes these is an email-enumeration oracle:
    // anybody could test an address and learn whether Leif knows it.
    signupReply(status);

    const response = await post({ email: "ada@example.com" });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({ status: "ok", message: SUCCESS });
  });

  it("never claims somebody was added", async () => {
    // The wording has to be true of all six outcomes, including the two
    // that record nothing until Leif has looked.
    signupReply("ambiguous");

    const body = await (await post({ email: "ada@example.com" })).json();

    expect(body.message).toBe(SUCCESS);
    expect(body.message).not.toMatch(/added|on the list|signed up|you're in/i);
  });

  it("tells the truth when the write actually failed", async () => {
    // The one lie that would cost somebody a place is thanking them for
    // interest that was never recorded.
    rpcCalls.replies["join_practice_waitlist"] = {
      data: null,
      error: { message: "connection reset" },
    };

    const response = await post({ email: "ada@example.com" });
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body.message).toBe(RETRY);
    expect(body.message).not.toBe(SUCCESS);
  });

  it("tells the truth when the offering is missing", async () => {
    signupReply("offer-missing");

    const response = await post({ email: "ada@example.com" });
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body.message).toBe(RETRY);
  });

  it("lets somebody fix a typo", async () => {
    // The only thing worth distinguishing, and it reveals nothing about
    // who is on the list.
    const response = await post({ email: "not-an-email" });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.message).toBe("Please enter a valid email address.");
    expect(signupCall()).toBeUndefined();
  });
});

describe("what it asks the database to do", () => {
  it("submits the address and nothing else", async () => {
    signupReply("joined");

    await post({ email: "  Ada@Example.COM  " });

    // Trimmed here, normalized in the database. The function does not get
    // to decide what canonical means.
    expect(signupCall()?.args).toEqual({
      p_email: "Ada@Example.COM",
      p_source: "public_form",
    });
  });

  it("cannot be told which waitlist to join", async () => {
    // The offering is resolved inside the RPC. Anything the caller sends
    // about an offer, cohort, status or contact is simply not passed on.
    signupReply("joined");

    await post({
      email: "ada@example.com",
      offerId: 1,
      offer_id: 1,
      cohortId: 99,
      status: "converted",
      contact_id: 7,
      source: "manual",
    });

    expect(Object.keys(signupCall()!.args).sort()).toEqual([
      "p_email",
      "p_source",
    ]);
    expect(signupCall()?.args.p_source).toBe("public_form");
  });

  it("refuses an action it was not built for", async () => {
    const response = await post({ action: "delete", email: "ada@example.com" });

    expect(response.status).toBe(400);
    expect((await response.json()).status).toBe("unknown-action");
    expect(signupCall()).toBeUndefined();
  });

  it("accepts only POST", async () => {
    const response = await handler(
      new Request("https://example.test/functions/v1/practice_waitlist", {
        method: "GET",
      }),
    );

    expect(response.status).toBe(405);
    expect(signupCall()).toBeUndefined();
  });

  it("survives a body that is not JSON", async () => {
    const response = await handler(
      new Request("https://example.test/functions/v1/practice_waitlist", {
        method: "POST",
        body: "{not json",
      }),
    );

    expect(response.status).toBe(400);
    expect(signupCall()).toBeUndefined();
  });
});

describe("the honeypot", () => {
  it("writes nothing when the hidden field is filled in", async () => {
    signupReply("joined");

    const response = await post({
      email: "bot@example.com",
      website: "http://spam.example",
    });

    expect(signupCall()).toBeUndefined();
    // Answered with the ordinary success reply, so a bot learns nothing
    // from having been refused.
    expect((await response.json()).message).toBe(SUCCESS);
  });

  it("ignores an empty hidden field, which is what a person sends", async () => {
    signupReply("joined");

    await post({ email: "ada@example.com", website: "" });

    expect(signupCall()).toBeDefined();
  });
});

describe("the rate limiter", () => {
  const FORWARDED = { "x-forwarded-for": "203.0.113.9, 10.0.0.1" };

  it("counts an attempt against an opaque bucket, never the address", async () => {
    signupReply("joined");

    await post({ email: "ada@example.com" }, FORWARDED);

    const limit = rpcCalls.current.find(
      (call) => call.name === "consume_public_form_attempt",
    );
    expect(limit).toBeDefined();
    const bucket = limit!.args.p_bucket as string;
    // A SHA-256 hex digest of a salted address — not the address.
    expect(bucket).toMatch(/^[0-9a-f]{64}$/);
    expect(bucket).not.toContain("203.0.113.9");
  });

  it("refuses once the window is spent, and does not write", async () => {
    rpcCalls.replies["consume_public_form_attempt"] = {
      data: false,
      error: null,
    };
    signupReply("joined");

    const response = await post({ email: "ada@example.com" }, FORWARDED);

    expect(response.status).toBe(429);
    expect(signupCall()).toBeUndefined();
  });

  it("FAILS CLOSED when the limiter itself is broken", async () => {
    // An outage in the counter must not become unlimited unauthenticated
    // writes through an endpoint holding the service role. A signup
    // somebody can retry in a minute is the better failure.
    rpcCalls.replies["consume_public_form_attempt"] = {
      data: null,
      error: { message: "relation does not exist" },
    };
    signupReply("joined");

    const response = await post({ email: "ada@example.com" }, FORWARDED);

    expect(response.status).toBe(503);
    expect(signupCall()).toBeUndefined();
    // Truthful and retryable — never thanked for a signup that did not
    // happen.
    expect((await response.json()).message).toBe(RETRY);
  });

  it("FAILS CLOSED when it cannot identify the client", async () => {
    // Behind Supabase's edge there is always a client address, so none
    // means something is wrong upstream — and it is also what stripping
    // headers to evade the counter would produce.
    signupReply("joined");

    // Explicitly no address header of any kind.
    const response = await post({ email: "ada@example.com" }, {});

    expect(response.status).toBe(503);
    expect(
      rpcCalls.current.some(
        (call) => call.name === "consume_public_form_attempt",
      ),
    ).toBe(false);
    expect(signupCall()).toBeUndefined();
  });
});

describe("whose address the limiter counts", () => {
  const bucketFor = async (headers: Record<string, string>) => {
    rpcCalls.current = [];
    signupReply("joined");
    await post({ email: "ada@example.com" }, headers);
    return rpcCalls.current.find(
      (call) => call.name === "consume_public_form_attempt",
    )?.args.p_bucket as string | undefined;
  };

  it("cannot be reset by a submitter forging X-Forwarded-For", async () => {
    // X-Forwarded-For is a LIST and each proxy APPENDS. A submitter who
    // sends their own value has it kept and OUR edge's observation
    // appended after it — so trusting the first entry would let anybody
    // mint a fresh bucket per request and bypass the limit entirely.
    // Same real client, three different forged prefixes.
    const a = await bucketFor({ "x-forwarded-for": "1.1.1.1, 203.0.113.9" });
    const b = await bucketFor({ "x-forwarded-for": "2.2.2.2, 203.0.113.9" });
    const c = await bucketFor({
      "x-forwarded-for": "9.9.9.9, 8.8.8.8, 203.0.113.9",
    });

    expect(a).toBeDefined();
    expect(b).toBe(a);
    expect(c).toBe(a);
  });

  it("gives genuinely different clients different buckets", async () => {
    const a = await bucketFor({ "x-forwarded-for": "203.0.113.9" });
    const b = await bucketFor({ "x-forwarded-for": "198.51.100.4" });

    expect(a).not.toBe(b);
  });

  it("prefers the header the edge sets and the client cannot", async () => {
    // cf-connecting-ip is written by the edge, which strips any
    // client-supplied copy — a single trustworthy value rather than a
    // list to reason about.
    const viaEdge = await bucketFor({
      "cf-connecting-ip": "203.0.113.9",
      "x-forwarded-for": "1.1.1.1, 198.51.100.4",
    });
    const viaForwarded = await bucketFor({
      "x-forwarded-for": "7.7.7.7, 203.0.113.9",
    });

    expect(viaEdge).toBe(viaForwarded);
  });
});

describe("CORS", () => {
  it("answers the preflight a cross-origin embed sends first", async () => {
    // Through the composed entry point, which is what is actually served —
    // the handler alone would answer 405, and an embed that cannot
    // preflight cannot submit at all.
    const response = await serveHandler(
      new Request("https://example.test/functions/v1/practice_waitlist", {
        method: "OPTIONS",
      }),
    );

    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("puts the CORS headers on a real answer too", async () => {
    signupReply("joined");

    const response = await serveHandler(
      new Request("https://example.test/functions/v1/practice_waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "ada@example.com" }),
      }),
    );

    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });
});
