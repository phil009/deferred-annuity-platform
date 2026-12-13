import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../errors";
import { InMemoryStore, inMemoryUnitOfWork } from "../repositories/in-memory";
import { createAuthService, type AuthProvider } from "./auth-service";

function fakeProvider(overrides: Partial<AuthProvider> = {}): AuthProvider {
  return {
    signUp: vi.fn(async () => ({ userId: "u-new", hasSession: true })),
    signIn: vi.fn(async ({ email }) => ({ userId: "u-existing", email })),
    signOut: vi.fn(async () => undefined),
    ...overrides,
  };
}

let store: InMemoryStore;

beforeEach(() => {
  store = new InMemoryStore();
});

describe("signUp", () => {
  it("creates the app user as a CUSTOMER and audits the sign-up", async () => {
    const service = createAuthService({ provider: fakeProvider(), uow: inMemoryUnitOfWork(store) });

    const result = await service.signUp({ email: "Ada@Example.com", password: "x", appUrl: "http://localhost" });

    expect(result.redirectTo).toBe("/dashboard");
    expect(store.users.get("u-new")).toMatchObject({ email: "ada@example.com", role: "CUSTOMER" });
    expect(store.audit.map((a) => a.action)).toEqual(["user.signed_up"]);
  });

  it("does not redirect when email confirmation is pending", async () => {
    const provider = fakeProvider({ signUp: vi.fn(async () => ({ userId: "u-new", hasSession: false })) });
    const service = createAuthService({ provider, uow: inMemoryUnitOfWork(store) });

    expect(
      (await service.signUp({ email: "a@b.co", password: "x", appUrl: "http://localhost" })).redirectTo,
    ).toBeNull();
  });
});

describe("signIn", () => {
  it("sends staff to their own area based on the role stored in our database", async () => {
    store.users.set("u-existing", {
      id: "u-existing",
      email: "ops@x.co",
      role: "OPERATIONS_OFFICER",
      customerId: null,
      createdAt: new Date(),
    });
    const service = createAuthService({ provider: fakeProvider(), uow: inMemoryUnitOfWork(store) });

    const result = await service.signIn({ email: "ops@x.co", password: "x" });

    expect(result.redirectTo).toBe("/ops");
    expect(store.audit[0]).toMatchObject({ action: "user.signed_in", actorRole: "OPERATIONS_OFFICER" });
  });

  it("never grants a staff role to a user missing from our database", async () => {
    const service = createAuthService({ provider: fakeProvider(), uow: inMemoryUnitOfWork(store) });

    const result = await service.signIn({ email: "someone@x.co", password: "x" });

    expect(result.redirectTo).toBe("/dashboard");
    expect(store.users.get("u-existing")?.role).toBe("CUSTOMER");
  });

  it("propagates provider rejections and writes nothing", async () => {
    const provider = fakeProvider({
      signIn: vi.fn(async () => {
        throw new AppError("VALIDATION", "Invalid email or password.");
      }),
    });
    const service = createAuthService({ provider, uow: inMemoryUnitOfWork(store) });

    await expect(service.signIn({ email: "a@b.co", password: "bad" })).rejects.toThrow("Invalid email or password.");
    expect(store.audit).toHaveLength(0);
  });
});
