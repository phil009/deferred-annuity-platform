import { randomUUID } from "node:crypto";
import type { AuditEntryInput, AuditRepository } from "./audit-repository";
import type { ContributionRecord, ContributionRepository } from "./contribution-repository";
import type { CustomerRecord, CustomerRepository, NewCustomer } from "./customer-repository";
import type { Repositories, UnitOfWork } from "./index";
import type { NewNotification, NotificationRepository } from "./notification-repository";
import type { PolicyRecord, PolicyRepository } from "./policy-repository";
import type { RateRecord, RateRepository } from "./rate-repository";
import type { AppUserRecord, UserRepository } from "./user-repository";

/**
 * In-memory repositories for fast service-level unit tests.
 * The unit of work snapshots state and restores it if the work throws,
 * mimicking a database transaction rollback.
 */
export class InMemoryStore {
  users = new Map<string, AppUserRecord>();
  audit: (AuditEntryInput & { createdAt: Date })[] = [];
  customers = new Map<string, NewCustomer & { id: string }>();
  rates: RateRecord[] = [];
  policies = new Map<string, PolicyRecord>();
  statusHistory: { policyId: string; from: string | null; to: string; reason: string; actorId: string | null }[] = [];
  contributions = new Map<string, ContributionRecord>();
  notifications: NewNotification[] = [];

  snapshot() {
    return structuredClone({
      users: this.users,
      audit: this.audit,
      customers: this.customers,
      rates: this.rates,
      policies: this.policies,
      statusHistory: this.statusHistory,
      contributions: this.contributions,
      notifications: this.notifications,
    });
  }

  restore(s: ReturnType<InMemoryStore["snapshot"]>) {
    Object.assign(this, s);
  }
}

function userRepository(store: InMemoryStore): UserRepository {
  return {
    async findById(id) {
      const user = store.users.get(id);
      if (!user) return null;
      const customer = [...store.customers.values()].find((c) => c.userId === id);
      return { ...user, customerId: customer?.id ?? user.customerId };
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

function customerRepository(store: InMemoryStore): CustomerRepository {
  // The hash stays inside the store, as it does in the database: records never carry it.
  const toRecord = (c: NewCustomer & { id: string }): CustomerRecord => {
    const record: Partial<NewCustomer & { id: string }> = { ...c };
    delete record.ninHash;
    return record as CustomerRecord;
  };
  return {
    async findByUserId(userId) {
      const c = [...store.customers.values()].find((x) => x.userId === userId);
      return c ? toRecord(c) : null;
    },
    async findById(id) {
      const c = store.customers.get(id);
      return c ? toRecord(c) : null;
    },
    async existsByNinHash(ninHash) {
      return [...store.customers.values()].some((c) => c.ninHash === ninHash);
    },
    async create(input) {
      if ([...store.customers.values()].some((c) => c.ninHash === input.ninHash || c.userId === input.userId)) {
        throw new Error("unique constraint violated");
      }
      const c = { ...input, id: randomUUID() };
      store.customers.set(c.id, c);
      return toRecord(c);
    },
  };
}

function rateRepository(store: InMemoryStore): RateRepository {
  return {
    async findEffective(productCode, at) {
      return (
        store.rates
          .filter(
            (r) => r.productCode === productCode && r.effectiveFrom <= at && (!r.effectiveTo || r.effectiveTo > at),
          )
          .sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime())[0] ?? null
      );
    },
  };
}

function policyRepository(store: InMemoryStore): PolicyRepository {
  return {
    async createQuoted(input) {
      const id = randomUUID();
      const { quote, beneficiaries, actorId, ...policy } = input;
      const record: PolicyRecord = {
        ...policy,
        id,
        status: "QUOTED",
        activatedAt: null,
        version: 0,
        createdAt: new Date(),
        quote: {
          id: randomUUID(),
          dateOfBirth: quote.dateOfBirth,
          projectedFundMinor: quote.projectedFundMinor,
          projectedMonthlyIncomeMinor: quote.projectedMonthlyIncomeMinor,
          mortalityTable: quote.mortalityTable,
          expiresAt: quote.expiresAt,
        },
        beneficiaries: beneficiaries.map((b) => ({ ...b, id: randomUUID() })),
      };
      store.policies.set(id, record);
      store.statusHistory.push({ policyId: id, from: null, to: "QUOTED", reason: "Application submitted", actorId });
      return structuredClone(record);
    },
    async findById(id) {
      const p = store.policies.get(id);
      return p ? structuredClone(p) : null;
    },
    async listByCustomer(customerId) {
      return [...store.policies.values()].filter((p) => p.customerId === customerId).map((p) => structuredClone(p));
    },
    async countOpenApplications(customerId) {
      return [...store.policies.values()].filter(
        (p) => p.customerId === customerId && (p.status === "QUOTED" || p.status === "PENDING_PAYMENT"),
      ).length;
    },
    async changeStatus(change) {
      const p = store.policies.get(change.id);
      if (!p || p.status !== change.from || p.version !== change.expectedVersion) return null;
      const updated: PolicyRecord = {
        ...p,
        status: change.to,
        version: p.version + 1,
        activatedAt: change.activatedAt ?? p.activatedAt,
      };
      store.policies.set(p.id, updated);
      store.statusHistory.push({
        policyId: p.id,
        from: change.from,
        to: change.to,
        reason: change.reason,
        actorId: change.actorId,
      });
      return structuredClone(updated);
    },
  };
}

function contributionRepository(store: InMemoryStore): ContributionRepository {
  return {
    async createMany(items) {
      for (const item of items) {
        if ([...store.contributions.values()].some((c) => c.idempotencyKey === item.idempotencyKey)) {
          throw new Error("unique constraint violated: idempotency_key");
        }
        const id = randomUUID();
        store.contributions.set(id, {
          ...item,
          id,
          status: "SCHEDULED",
          attemptCount: 0,
          providerReference: null,
          failureReason: null,
          paidAt: null,
        });
      }
    },
    async listByPolicy(policyId) {
      return [...store.contributions.values()]
        .filter((c) => c.policyId === policyId)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
        .map((c) => structuredClone(c));
    },
    async claim(ids) {
      let count = 0;
      for (const id of ids) {
        const c = store.contributions.get(id);
        if (c && (c.status === "SCHEDULED" || c.status === "FAILED")) {
          store.contributions.set(id, {
            ...c,
            status: "PROCESSING",
            attemptCount: c.attemptCount + 1,
            failureReason: null,
          });
          count++;
        }
      }
      return count;
    },
    async markPaid(ids, { providerReference, paidAt }) {
      for (const id of ids) {
        const c = store.contributions.get(id);
        if (c?.status === "PROCESSING")
          store.contributions.set(id, { ...c, status: "PAID", providerReference, paidAt });
      }
    },
    async markFailed(ids, reason) {
      for (const id of ids) {
        const c = store.contributions.get(id);
        if (c?.status === "PROCESSING") store.contributions.set(id, { ...c, status: "FAILED", failureReason: reason });
      }
    },
  };
}

function notificationRepository(store: InMemoryStore): NotificationRepository {
  return {
    async create(input) {
      store.notifications.push(input);
    },
  };
}

export function inMemoryRepositories(store: InMemoryStore): Repositories {
  return {
    users: userRepository(store),
    audit: auditRepository(store),
    customers: customerRepository(store),
    rates: rateRepository(store),
    policies: policyRepository(store),
    contributions: contributionRepository(store),
    notifications: notificationRepository(store),
  };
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
