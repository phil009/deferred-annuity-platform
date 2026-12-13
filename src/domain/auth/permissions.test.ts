import { describe, expect, it } from "vitest";
import { PERMISSIONS, ROLES, can, homePathFor, isStaff, type Permission } from "./permissions";

describe("can", () => {
  it("lets customers act only on their own policies", () => {
    expect(can("CUSTOMER", "policy:buy")).toBe(true);
    expect(can("CUSTOMER", "policy:read:own")).toBe(true);
    expect(can("CUSTOMER", "proof-of-life:submit:own")).toBe(true);

    expect(can("CUSTOMER", "policy:read:any")).toBe(false);
    expect(can("CUSTOMER", "proof-of-life:review")).toBe(false);
    expect(can("CUSTOMER", "audit:read")).toBe(false);
    expect(can("CUSTOMER", "death:report")).toBe(false);
  });

  it("lets operations officers review evidence, report deaths and read the audit log", () => {
    expect(can("OPERATIONS_OFFICER", "policy:read:any")).toBe(true);
    expect(can("OPERATIONS_OFFICER", "proof-of-life:review")).toBe(true);
    expect(can("OPERATIONS_OFFICER", "death:report")).toBe(true);
    expect(can("OPERATIONS_OFFICER", "audit:read")).toBe(true);
  });

  it("does not let operations officers administer users, rates or jobs", () => {
    expect(can("OPERATIONS_OFFICER", "user:manage")).toBe(false);
    expect(can("OPERATIONS_OFFICER", "rate:manage")).toBe(false);
    expect(can("OPERATIONS_OFFICER", "jobs:run")).toBe(false);
  });

  it("gives admins every staff permission plus administration", () => {
    for (const p of [
      "policy:read:any",
      "proof-of-life:review",
      "audit:read",
      "user:manage",
      "rate:manage",
      "jobs:run",
    ] as const) {
      expect(can("ADMIN", p)).toBe(true);
    }
  });

  it("keeps staff out of customer-only actions such as buying a policy", () => {
    expect(can("ADMIN", "policy:buy")).toBe(false);
    expect(can("OPERATIONS_OFFICER", "policy:buy")).toBe(false);
  });

  it("grants every permission to at least one role (no dead permissions)", () => {
    const unused = PERMISSIONS.filter((p: Permission) => !ROLES.some((r) => can(r, p)));
    expect(unused).toEqual([]);
  });
});

describe("isStaff", () => {
  it("is true only for operations officers and admins", () => {
    expect(isStaff("CUSTOMER")).toBe(false);
    expect(isStaff("OPERATIONS_OFFICER")).toBe(true);
    expect(isStaff("ADMIN")).toBe(true);
  });
});

describe("homePathFor", () => {
  it("sends each role to its own area", () => {
    expect(homePathFor("CUSTOMER")).toBe("/dashboard");
    expect(homePathFor("OPERATIONS_OFFICER")).toBe("/ops");
    expect(homePathFor("ADMIN")).toBe("/admin");
  });
});
