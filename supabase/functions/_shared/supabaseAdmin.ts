import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { createClient } from "jsr:@supabase/supabase-js@2";

// Supabase provides the project's secret keys as a JSON object keyed by name.
const getSecretKey = (): string => {
  const secretKeys: Record<string, unknown> = JSON.parse(
    Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}",
  );
  const secretKey = secretKeys.default;
  if (typeof secretKey !== "string" || !secretKey) {
    throw new Error("SUPABASE_SECRET_KEYS has no 'default' secret key");
  }
  return secretKey;
};

export const supabaseAdmin: SupabaseClient = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  getSecretKey(),
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  },
);
