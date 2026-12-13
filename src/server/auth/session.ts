import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import type { Permission } from "@/domain/auth/permissions";
import { db } from "../db";
import { isAppError } from "../errors";
import { prismaUserRepository } from "../repositories/user-repository";
import { createSupabaseServerClient } from "../supabase/server-client";
import { assertPermission, type CurrentUser } from "./guards";

/**
 * Resolves the current user once per request.
 *
 * `getClaims()` verifies the JWT signature, unlike `getSession()`, which trusts
 * the cookie. The role is then read from our own users table, never from the token's
 * user_metadata, which users can edit.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  // Session reads are per-request: opt out of prerendering before the auth client
  // reads the clock to check token expiry.
  await connection();
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) return null;

  const user = await prismaUserRepository(db()).findById(data.claims.sub);
  if (!user) return null;

  return { id: user.id, email: user.email, role: user.role, customerId: user.customerId };
});

/** For server actions and route handlers: throws AppError (401/403) when not allowed. */
export async function requirePermission(permission: Permission): Promise<CurrentUser> {
  return assertPermission(await getCurrentUser(), permission);
}

/**
 * For pages: redirects instead of throwing. Call it at the top of every protected page;
 * layouts alone are not enough because they do not re-render on client navigation.
 */
export async function requirePagePermission(permission: Permission, currentPath: string): Promise<CurrentUser> {
  const user = await getCurrentUser();
  try {
    return assertPermission(user, permission);
  } catch (e) {
    if (isAppError(e) && e.code === "UNAUTHENTICATED") {
      redirect(`/login?next=${encodeURIComponent(currentPath)}`);
    }
    redirect("/forbidden");
  }
}
