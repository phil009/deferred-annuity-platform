import { beforeEach, describe, expect, it } from "vitest";
import type { CurrentUser } from "../auth/guards";
import { AppError } from "../errors";
import { InMemoryStore, inMemoryUnitOfWork } from "../repositories/in-memory";
import { createUserAdminService } from "./user-admin-service";

const admin: CurrentUser = { id: "admin-1", email: "admin@lifecore.example", role: "ADMIN", customerId: null };
const officer: CurrentUser = {
  id: "ops-1",
  email: "ops@lifecore.example",
  role: "OPERATIONS_OFFICER",
  customerId: null,
};

let store: InMemoryStore;
let service: ReturnType<typeof createUserAdminService>;

beforeEach(() => {
  store = new InMemoryStore();
  store.users.set(admin.id, { ...admin, createdAt: new Date() });
  store.users.set(officer.id, { ...officer, createdAt: new Date() });
  store.users.set("new-1", {
    id: "new-1",
    email: "new@example.com",
    role: "CUSTOMER",
    customerId: null,
    createdAt: new Date(),
  });
  store.users.set("cust-1", {
    id: "cust-1",
    email: "ada@example.com",
    role: "CUSTOMER",
    customerId: "c-1",
    createdAt: new Date(),
  });
  service = createUserAdminService({ uow: inMemoryUnitOfWork(store) });
});

async function errorCode(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "NO_ERROR";
  } catch (e) {
    return e instanceof AppError ? e.code : "NOT_APP_ERROR";
  }
}

describe("changeRole", () => {
  it("lets an admin promote a user and records who did it in the audit log", async () => {
    const updated = await service.changeRole(admin, { userId: "new-1", role: "OPERATIONS_OFFICER" });

    expect(updated.role).toBe("OPERATIONS_OFFICER");
    expect(store.audit).toHaveLength(1);
    expect(store.audit[0]).toMatchObject({
      actorId: "admin-1",
      actorRole: "ADMIN",
      action: "user.role_changed",
      entityType: "user",
      entityId: "new-1",
      metadata: { from: "CUSTOMER", to: "OPERATIONS_OFFICER" },
    });
  });

  it("refuses operations officers and customers", async () => {
    expect(await errorCode(service.changeRole(officer, { userId: "new-1", role: "ADMIN" }))).toBe("FORBIDDEN");
    const customer: CurrentUser = { id: "cust-1", email: "ada@example.com", role: "CUSTOMER", customerId: "c-1" };
    expect(await errorCode(service.changeRole(customer, { userId: "cust-1", role: "ADMIN" }))).toBe("FORBIDDEN");
    expect(store.audit).toHaveLength(0);
  });

  it("refuses anonymous callers", async () => {
    expect(await errorCode(service.changeRole(null, { userId: "new-1", role: "ADMIN" }))).toBe("UNAUTHENTICATED");
  });

  it("stops an admin changing their own role", async () => {
    expect(await errorCode(service.changeRole(admin, { userId: "admin-1", role: "CUSTOMER" }))).toBe("INVALID_STATE");
  });

  it("stops a customer who holds policies being made staff", async () => {
    expect(await errorCode(service.changeRole(admin, { userId: "cust-1", role: "OPERATIONS_OFFICER" }))).toBe(
      "INVALID_STATE",
    );
    expect(store.users.get("cust-1")?.role).toBe("CUSTOMER");
  });

  it("returns NOT_FOUND for an unknown user", async () => {
    expect(await errorCode(service.changeRole(admin, { userId: "nope", role: "ADMIN" }))).toBe("NOT_FOUND");
  });

  it("writes no audit entry when the role is unchanged", async () => {
    await service.changeRole(admin, { userId: "ops-1", role: "OPERATIONS_OFFICER" });
    expect(store.audit).toHaveLength(0);
  });
});

describe("listUsers", () => {
  it("is admin only", async () => {
    expect(await errorCode(service.listUsers(officer))).toBe("FORBIDDEN");
    expect((await service.listUsers(admin)).length).toBe(4);
  });
});
