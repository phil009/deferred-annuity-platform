/**
 * Role-based access control: the single source of truth for which role may do what.
 * Pure module (no framework imports) so every rule is unit-tested.
 *
 * Ownership ("a customer only sees their own policies") is enforced separately,
 * in the repositories, by filtering on the caller's customer id.
 */
export const ROLES = ["CUSTOMER", "OPERATIONS_OFFICER", "ADMIN"] as const;
export type AppRole = (typeof ROLES)[number];

export const PERMISSIONS = [
  "quote:create",
  "policy:buy",
  "policy:read:own",
  "policy:read:any",
  "contribution:manage:own",
  "payout-account:manage:own",
  "proof-of-life:submit:own",
  "proof-of-life:review",
  "death:report",
  "audit:read",
  "user:manage",
  "rate:manage",
  "jobs:run",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const STAFF_PERMISSIONS: readonly Permission[] = [
  "policy:read:any",
  "proof-of-life:review",
  "death:report",
  "audit:read",
];

const ROLE_PERMISSIONS: Record<AppRole, readonly Permission[]> = {
  CUSTOMER: [
    "quote:create",
    "policy:buy",
    "policy:read:own",
    "contribution:manage:own",
    "payout-account:manage:own",
    "proof-of-life:submit:own",
  ],
  OPERATIONS_OFFICER: STAFF_PERMISSIONS,
  // Admins administer the platform but do not buy policies as customers.
  ADMIN: [...STAFF_PERMISSIONS, "user:manage", "rate:manage", "jobs:run"],
};

export function can(role: AppRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function isStaff(role: AppRole): boolean {
  return role === "OPERATIONS_OFFICER" || role === "ADMIN";
}

/** Where each role lands after signing in. */
export function homePathFor(role: AppRole): string {
  switch (role) {
    case "CUSTOMER":
      return "/dashboard";
    case "OPERATIONS_OFFICER":
      return "/ops";
    case "ADMIN":
      return "/admin";
  }
}
