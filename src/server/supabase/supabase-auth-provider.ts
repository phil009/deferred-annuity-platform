import "server-only";
import { AppError } from "../errors";
import type { AuthProvider } from "../services/auth-service";
import { createSupabaseServerClient } from "./server-client";

/**
 * Supabase Auth adapter. Error messages are deliberately generic so the
 * forms cannot be used to find out which email addresses have accounts.
 */
export const supabaseAuthProvider: AuthProvider = {
  async signUp({ email, password, emailRedirectTo }) {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo } });
    if (error || !data.user) {
      if (error?.code === "weak_password") {
        throw new AppError(
          "VALIDATION",
          "Choose a stronger password: at least 10 characters with upper case, lower case and a number.",
        );
      }
      throw new AppError("VALIDATION", "We could not create that account. If you already have one, sign in instead.");
    }
    return { userId: data.user.id, hasSession: data.session !== null };
  },

  async signIn({ email, password }) {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !data.user?.email) {
      throw new AppError("VALIDATION", "Invalid email or password.");
    }
    return { userId: data.user.id, email: data.user.email };
  },

  async signOut() {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
  },
};
