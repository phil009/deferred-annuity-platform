import { describe, expect, it } from "vitest";
import { AppError } from "../errors";
import { assertAuthenticated, assertCanAccessCustomer, assertPermission, type CurrentUser } from "./guards";

const customer: CurrentUser = { id: "u-1", email: "ada@example.com", role: "CUSTOMER", customerId: "c-1" };
const newCustomer: CurrentUser = { ...customer, id: "u-9", customerId: null };
const officer: CurrentUser = { id: "u-2", email: "ops@example.com", role: "OPERATIONS_OFFICER", customerId: null };
const admin: CurrentUser = { id: "u-3", email: "admin@example.com", role: "ADMIN", customerId: null };

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
    return undefined;
  } catch (e) {
    return e instanceof AppError ? e.code : "NOT_APP_ERROR";
  }
}

describe("assertAuthenticated", () => {
  it("rejects anonymous callers", () => {
    expect(codeOf(() => assertAuthenticated(null))).toBe("UNAUTHENTICATED");
  });

  it("returns the user when signed in", () => {
    expect(assertAuthenticated(customer)).toBe(customer);
  });
});

describe("assertPermission", () => {
  it("returns 401-style error for anonymous callers before checking the role", () => {
    expect(codeOf(() => assertPermission(null, "audit:read"))).toBe("UNAUTHENTICATED");
  });

  it("rejects a customer calling a staff-only action", () => {
    expect(codeOf(() => assertPermission(customer, "audit:read"))).toBe("FORBIDDEN");
    expect(codeOf(() => assertPermission(customer, "proof-of-life:review"))).toBe("FORBIDDEN");
  });

  it("rejects an officer calling an admin-only action", () => {
    expect(codeOf(() => assertPermission(officer, "user:manage"))).toBe("FORBIDDEN");
  });

  it("allows a role that holds the permission", () => {
    expect(assertPermission(officer, "audit:read")).toBe(officer);
    expect(assertPermission(admin, "user:manage")).toBe(admin);
  });
});

describe("assertCanAccessCustomer", () => {
  it("lets a customer access their own records", () => {
    expect(assertCanAccessCustomer(customer, "c-1")).toBe(customer);
  });

  it("stops a customer reading another customer's records", () => {
    expect(codeOf(() => assertCanAccessCustomer(customer, "c-2"))).toBe("FORBIDDEN");
  });

  it("stops a signed-up user with no customer profile matching anything", () => {
    expect(codeOf(() => assertCanAccessCustomer(newCustomer, "c-1"))).toBe("FORBIDDEN");
  });

  it("lets staff read any customer's records", () => {
    expect(assertCanAccessCustomer(officer, "c-2")).toBe(officer);
    expect(assertCanAccessCustomer(admin, "c-2")).toBe(admin);
  });

  it("rejects anonymous callers", () => {
    expect(codeOf(() => assertCanAccessCustomer(null, "c-1"))).toBe("UNAUTHENTICATED");
  });
});
