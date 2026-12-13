import { homePathFor } from "@/domain/auth/permissions";
import type { UnitOfWork } from "../repositories";

/** The identity provider (Supabase Auth in production). Abstracted so the service is testable. */
export interface AuthProvider {
  /** Returns the new user's id, and whether a session was created (false when email confirmation is required). */
  signUp(input: {
    email: string;
    password: string;
    emailRedirectTo: string;
  }): Promise<{ userId: string; hasSession: boolean }>;
  signIn(input: { email: string; password: string }): Promise<{ userId: string; email: string }>;
  signOut(): Promise<void>;
}

export interface AuthService {
  signUp(input: { email: string; password: string; appUrl: string }): Promise<{ redirectTo: string | null }>;
  signIn(input: { email: string; password: string }): Promise<{ redirectTo: string }>;
  signOut(): Promise<void>;
}

export function createAuthService(deps: { provider: AuthProvider; uow: UnitOfWork }): AuthService {
  return {
    async signUp({ email, password, appUrl }) {
      const { userId, hasSession } = await deps.provider.signUp({
        email,
        password,
        emailRedirectTo: `${appUrl}/login`,
      });

      await deps.uow(async (r) => {
        await r.users.ensure({ id: userId, email });
        await r.audit.append({
          actorId: userId,
          actorRole: "CUSTOMER",
          action: "user.signed_up",
          entityType: "user",
          entityId: userId,
        });
      });

      // With email confirmation on, there is no session yet: the page asks them to check their email.
      return { redirectTo: hasSession ? homePathFor("CUSTOMER") : null };
    },

    async signIn({ email, password }) {
      const identity = await deps.provider.signIn({ email, password });
      const user = await deps.uow(async (r) => {
        // Self-heals if the app row was never created (e.g. sign-up interrupted after the auth step).
        const u = await r.users.ensure({ id: identity.userId, email: identity.email });
        await r.audit.append({
          actorId: u.id,
          actorRole: u.role,
          action: "user.signed_in",
          entityType: "user",
          entityId: u.id,
        });
        return u;
      });
      return { redirectTo: homePathFor(user.role) };
    },

    async signOut() {
      await deps.provider.signOut();
    },
  };
}
