// Setup type definitions for built-in Supabase Runtime APIs
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { serveHandler } from "./practiceWaitlistHandler.ts";

// Deno wiring only. Every decision this endpoint makes lives in
// practiceWaitlistHandler.ts, which carries no `jsr:` import and is
// therefore testable under Node — the same split acuity_webhook uses
// between its index.ts and acuitySalesCallHandlers.ts.
Deno.serve(serveHandler);
