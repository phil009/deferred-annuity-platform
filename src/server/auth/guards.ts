import { can, type AppRole, type Permission } from "@/domain/auth/permissions";
import { forbidden, unauthenticated } from "../errors";

/** The signed-in principal, resolved from the verified Supabase JWT and our own users table. */
export interface CurrentUser {
  id: string;
  email: string;
  role: AppRole;
  /** Set once a customer has completed KYC; null for staff and new sign-ups. */
  customerId: string | null;
}

/**
 * Pure authorization checks, used by every page, route handler and server action.
 * They throw AppErrors; callers decide whether that becomes a redirect, a 401/403 or a form error.
 */
export function assertAuthenticated(user: CurrentUser | null): CurrentUser {
  if (!user) throw unauthenticated();
  return user;
}

export function assertPermission(user: CurrentUser | null, permission: Permission): CurrentUser {
  const u = assertAuthenticated(user);
  if (!can(u.role, permission)) throw forbidden();
  return u;
}

/**
 * Ownership check for customer-scoped resources. Staff with `policy:read:any` pass;
 * a customer passes only when the resource belongs to them.
 */
export function assertCanAccessCustomer(user: CurrentUser | null, ownerCustomerId: string): CurrentUser {
  const u = assertAuthenticated(user);
  if (can(u.role, "policy:read:any")) return u;
  if (u.role === "CUSTOMER" && u.customerId !== null && u.customerId === ownerCustomerId) return u;
  throw forbidden();
}
