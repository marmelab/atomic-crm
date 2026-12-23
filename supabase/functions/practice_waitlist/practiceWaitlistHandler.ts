import { corsHeaders, OptionsMiddleware } from "../_shared/cors.ts";
import { supabaseAdmin } from "../_shared/supabaseAdmin.ts";

// The Practice waitlist signup, reached from a page Leif owns but this
// project does not serve.
//
// WHY THIS IS NOT public_application. That function is reached from the
// CRM's own bundle (`/#/apply/...`), so `supabase.functions.invoke()`
// sends the anon key for it and it keeps `verify_jwt = true`. This form is
// a plain HTML snippet pasted into Squarespace — and later Showit — with
// no Supabase client and no key of any kind. So it follows the
// acuity_webhook / stripe_webhook precedent instead: `verify_jwt = false`,
// and the function owns its own validation.
//
// That is a deliberate trade. The embed carries NO credential, which is
// what makes it portable between site builders and what keeps a key out of
// a public page. What stands in for authentication is the shape of what
// the endpoint can do: one action, one field, and an RPC that resolves the
// offering itself. There is no parameter through which a caller can reach
// another waitlist, another table, or another programme.
//
// WHAT IT CANNOT DO. `anon` holds no table grants and every policy is
// `to authenticated` (§8b-signup); auth signup is disabled and a contract
// test fails if it returns. This function holds the service role, so the
// boundary is not "what can the browser reach" but "what does this code
// call" — and it calls exactly two RPCs, both revoked from public, anon
// and authenticated, both narrow.
//
// THE REPLY. Every legitimate outcome answers the same way, because a form
// that distinguishes them is an email-enumeration oracle: anybody could
// test an address and learn whether Leif knows it. "Thanks for your
// interest in The Practice!" is true of all of them and claims nothing
// about what was recorded — it does not tell somebody they were added when
// an ambiguous identity or a previous removal means Leif has to look
// first. A genuine technical failure reads differently and asks them to
// try again, because telling somebody their address was received when the
// write failed is the one lie that costs them a place.
//
// Mirrors nothing in src/ — there is no app-side equivalent to keep in
// sync, because the CRM's own way onto this waitlist is the existing
// "+ Add to Waitlist" flow, which writes through the authenticated
// dataProvider like every other CRM action.

const SUCCESS_MESSAGE = "Thanks for your interest in The Practice!";
const RETRY_MESSAGE =
  "Something went wrong on our end. Please try again in a moment.";

// Outcomes that are a real answer, however they turn out for Leif. Each one
// has either recorded a place, found one already there, or raised a
// question for him — none of them is a failure, and none of them is the
// submitter's problem.
const LEGITIMATE = new Set([
  "joined",
  "already-waiting",
  "already-converted",
  "previously-removed",
  "ambiguous",
  "do-not-engage",
]);

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });

const isPlausibleEmail = (email: string): boolean =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

// WHOSE address the limiter counts, and why not the obvious one.
//
// `X-Forwarded-For` is a LIST, and each proxy APPENDS to it. A submitter
// can therefore send `X-Forwarded-For: 1.2.3.4` and our edge will append
// their real address after it — so the FIRST entry is attacker-controlled
// and taking it would let anybody mint a fresh bucket per request and
// bypass the limit entirely. The LAST entry is the one our own closest
// proxy wrote, and is the only part of that header a client cannot forge.
//
// `cf-connecting-ip` is preferred where present because the edge sets it
// and strips any client-supplied copy, so it is a single trustworthy
// value rather than a list to reason about.
const clientAddress = (request: Request): string => {
  const direct = request.headers.get("cf-connecting-ip")?.trim();
  if (direct) return direct;

  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const hops = forwarded
    .split(",")
    .map((hop) => hop.trim())
    .filter((hop) => hop !== "");
  // Last, never first.
  return hops.length > 0 ? hops[hops.length - 1] : "";
};

// An opaque, salted bucket for the rate limiter. The table stores this and
// never an address, so the counter cannot be read back into a list of who
// visited. The salt is per-deployment where one is configured; without it
// the hash is still a pseudonym rather than an IP.
const rateLimitBucket = async (request: Request): Promise<string> => {
  const client = clientAddress(request);
  if (!client) return "";
  // Guarded because this module is also loaded by its test under Node,
  // where `Deno` does not exist. The salt is a deployment detail, not a
  // secret the function depends on being present.
  const salt =
    (typeof Deno !== "undefined"
      ? Deno.env.get("PUBLIC_FORM_RATE_LIMIT_SALT")
      : undefined) ?? "the-practice";
  const data = new TextEncoder().encode(`${salt}:${client}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
};

const handleSubmit = async (
  request: Request,
  payload: Record<string, unknown>,
): Promise<Response> => {
  // The honeypot, same as the application form's. A field a person never
  // sees and a crude bot fills in. Answered with the ordinary success
  // reply so a bot learns nothing from being refused.
  const honeypot = typeof payload.website === "string" ? payload.website : "";
  if (honeypot.trim() !== "") {
    return jsonResponse({ status: "ok", message: SUCCESS_MESSAGE });
  }

  const rawEmail = typeof payload.email === "string" ? payload.email : "";
  const email = rawEmail.trim();
  if (!email || email.length > 320 || !isPlausibleEmail(email)) {
    // The one thing worth telling somebody plainly: they can fix a typo.
    // It reveals nothing about who is on the list.
    return jsonResponse(
      {
        status: "invalid-email",
        message: "Please enter a valid email address.",
      },
      400,
    );
  }

  // Rate limit before the write, and FAIL CLOSED.
  //
  // This used to fall through when the limiter was broken or the client
  // could not be identified, on the reasoning that a counter must not take
  // the form down. That is the wrong trade for a public endpoint holding
  // the service role: failing open converts an outage in the limiter into
  // unlimited unauthenticated writes, which is a worse outcome than a
  // signup somebody can retry in a minute.
  //
  // So both "the limiter errored" and "we cannot tell who this is" answer
  // 503 with a truthful, retryable message. Nothing is written, and the
  // submitter is not told they are on a list they are not on.
  const bucket = await rateLimitBucket(request);
  if (!bucket) {
    // No trustworthy client address. Behind Supabase's edge there is
    // always one, so this means something is wrong upstream rather than
    // that the caller is anonymous — and it is also exactly what somebody
    // stripping headers to evade the counter would produce.
    console.error("practice_waitlist: no trustworthy client address");
    return jsonResponse({ status: "unavailable", message: RETRY_MESSAGE }, 503);
  }

  const { data: allowed, error: limitError } = await supabaseAdmin.rpc(
    "consume_public_form_attempt",
    { p_bucket: bucket, p_limit: 10, p_window: "00:10:00" },
  );
  if (limitError) {
    console.error("practice_waitlist: rate limiter failed", limitError.message);
    return jsonResponse({ status: "unavailable", message: RETRY_MESSAGE }, 503);
  }
  if (allowed === false) {
    return jsonResponse(
      {
        status: "rate-limited",
        message: "Too many attempts. Please try again shortly.",
      },
      429,
    );
  }

  const { data, error } = await supabaseAdmin.rpc("join_practice_waitlist", {
    p_email: email,
    p_source: "public_form",
  });

  if (error) {
    console.error("practice_waitlist: signup failed", error.message);
    return jsonResponse({ status: "error", message: RETRY_MESSAGE }, 500);
  }

  const status = (data as { status?: string } | null)?.status ?? "";

  if (LEGITIMATE.has(status)) {
    // Deliberately undifferentiated. Leif sees which of the six it was;
    // the browser never does.
    return jsonResponse({ status: "ok", message: SUCCESS_MESSAGE });
  }

  if (status === "invalid-email") {
    return jsonResponse(
      {
        status: "invalid-email",
        message: "Please enter a valid email address.",
      },
      400,
    );
  }

  // 'offer-missing', or anything this function has not been taught. Both
  // are our fault, and both must say so rather than thank somebody for
  // interest that was not recorded.
  console.error("practice_waitlist: unusable status", status);
  return jsonResponse({ status: "error", message: RETRY_MESSAGE }, 500);
};

// Exported so the contract below it can be tested without a running
// Deno server — the same reason every other function in this directory
// exports its handlers.
export const handler = async (request: Request): Promise<Response> => {
  if (request.method !== "POST") {
    return jsonResponse({ status: "method-not-allowed" }, 405);
  }

  let payload: Record<string, unknown>;
  try {
    payload = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse(
      { status: "invalid-request", message: RETRY_MESSAGE },
      400,
    );
  }

  // One action, named explicitly, so the endpoint cannot grow a second
  // meaning by accident later.
  const action = typeof payload.action === "string" ? payload.action : "submit";
  if (action !== "submit") {
    return jsonResponse({ status: "unknown-action" }, 400);
  }

  try {
    return await handleSubmit(request, payload);
  } catch (caught) {
    console.error("practice_waitlist: unhandled", caught);
    return jsonResponse({ status: "error", message: RETRY_MESSAGE }, 500);
  }
};

// The composed entry point: the CORS preflight an embedded cross-origin
// form sends before its POST, then the handler. Exported as one piece so a
// test exercises what is actually served rather than half of it.
export const serveHandler = (request: Request): Promise<Response> =>
  OptionsMiddleware(request, handler);
