import type { AuditEntryInput, AuditRepository } from "./audit-repository";
import type { Repositories, UnitOfWork } from "./index";
import type { AppUserRecord, UserRepository } from "./user-repository";

/**
 * In-memory repositories for fast service-level unit tests.
 * The unit of work snapshots state and restores it if the work throws,
 * mimicking a database transaction rollback.
 */
export class InMemoryStore {
  users = new Map<string, AppUserRecord>();
  audit: (AuditEntryInput & { createdAt: Date })[] = [];

  snapshot() {
    return { users: new Map(this.users), audit: [...this.audit] };
  }

  restore(s: ReturnType<InMemoryStore["snapshot"]>) {
    this.users = s.users;
    this.audit = s.audit;
  }
}

function userRepository(store: InMemoryStore): UserRepository {
  return {
    async findById(id) {
      return store.users.get(id) ?? null;
    },
    async ensure({ id, email }) {
      const existing = store.users.get(id);
      if (existing) return existing;
      const rec: AppUserRecord = {
        id,
        email: email.toLowerCase(),
        role: "CUSTOMER",
        customerId: null,
        createdAt: new Date(),
      };
      store.users.set(id, rec);
      return rec;
    },
    async list({ take }) {
      return [...store.users.values()].slice(0, take);
    },
    async updateRole(id, role) {
      const existing = store.users.get(id);
      if (!existing) throw new Error(`user ${id} not found`);
      const updated = { ...existing, role };
      store.users.set(id, updated);
      return updated;
    },
  };
}

function auditRepository(store: InMemoryStore): AuditRepository {
  return {
    async append(entry) {
      store.audit.push({ ...entry, createdAt: new Date() });
    },
  };
}

export function inMemoryRepositories(store: InMemoryStore): Repositories {
  return { users: userRepository(store), audit: auditRepository(store) };
}

export function inMemoryUnitOfWork(store: InMemoryStore): UnitOfWork {
  return async (work) => {
    const before = store.snapshot();
    try {
      return await work(inMemoryRepositories(store));
    } catch (e) {
      store.restore(before);
      throw e;
    }
  };
}
