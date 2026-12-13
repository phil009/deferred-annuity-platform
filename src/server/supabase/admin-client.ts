import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "../env";

let adminClient: SupabaseClient | undefined;

/**
 * Service-role client for privileged server-side work (creating auth users,
 * private storage). It bypasses RLS, so it must never reach the browser:
 * the `server-only` import above makes that a build error.
 */
export function supabaseAdmin(): SupabaseClient {
  if (!adminClient) {
    const { NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY } = env();
    adminClient = createClient(NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return adminClient;
}
