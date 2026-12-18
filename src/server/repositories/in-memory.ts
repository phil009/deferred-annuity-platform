import { randomUUID } from "node:crypto";
import { compareDates } from "@/domain/calendar";
import type { AuditEntryInput, AuditRepository } from "./audit-repository";
import type { ContributionRecord, ContributionRepository, NewContribution } from "./contribution-repository";
import type { CustomerRecord, CustomerRepository, NewCustomer } from "./customer-repository";
import type { Repositories, UnitOfWork } from "./index";
import type { JobRepository, JobSummary } from "./job-repository";
import type { NotificationRecord, NotificationRepository } from "./notification-repository";
import type { PolicyRecord, PolicyRepository } from "./policy-repository";
import type { RateRecord, RateRepository } from "./rate-repository";
import type { AppUserRecord, UserRepository } from "./user-repository";

type StoredJob = JobSummary & { dedupeKey: string; lockedAt: Date | null; lockedBy: string | null };

/**
 * In-memory repositories for fast service-level unit tests.
 * The unit of work snapshots state and restores it if the work throws,
 * mimicking a database transaction rollback. `clock` stands in for the database's
 * notion of "now" (used for updated-at timestamps), so tests can move time.
 */
export class InMemoryStore {
  clock: () => Date = () => new Date();
  users = new Map<string, AppUserRecord>();
  audit: (AuditEntryInput & { createdAt: Date })[] = [];
  customers = new Map<string, NewCustomer & { id: string }>();
  rates: RateRecord[] = [];
  policies = new Map<string, PolicyRecord>();
  statusHistory: { policyId: string; from: string | null; to: string; reason: string; actorId: string | null }[] = [];
  contributions = new Map<string, ContributionRecord>();
  notifications: NotificationRecord[] = [];
  jobs = new Map<string, StoredJob>();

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
      jobs: this.jobs,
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
      store.audit.push({ ...entry, createdAt: store.clock() });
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
        paymentMethodToken: null,
        version: 0,
        createdAt: store.clock(),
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
    async setPaymentMethod(id, token) {
      const p = store.policies.get(id);
      if (p) store.policies.set(id, { ...p, paymentMethodToken: token });
    },
    async listByStatus(status, take) {
      return [...store.policies.values()]
        .filter((p) => p.status === status)
        .slice(0, take)
        .map((p) => structuredClone(p));
    },
  };
}

function contributionRepository(store: InMemoryStore): ContributionRepository {
  const all = () => [...store.contributions.values()];
  const update = (id: string, patch: Partial<ContributionRecord>) => {
    const c = store.contributions.get(id);
    if (c) store.contributions.set(id, { ...c, ...patch, updatedAt: store.clock() });
  };
  const insert = (item: NewContribution) => {
    const id = randomUUID();
    store.contributions.set(id, {
      ...item,
      id,
      status: "SCHEDULED",
      attemptCount: 0,
      nextAttemptAt: null,
      providerReference: null,
      failureReason: null,
      paidAt: null,
      reminderSentAt: null,
      updatedAt: store.clock(),
    });
  };
  const exists = (key: string) => all().some((c) => c.idempotencyKey === key);

  return {
    async createMany(items) {
      for (const item of items) {
        if (exists(item.idempotencyKey)) throw new Error("unique constraint violated: idempotency_key");
        insert(item);
      }
    },
    async scheduleMany(items) {
      let count = 0;
      for (const item of items) {
        if (exists(item.idempotencyKey)) continue;
        insert(item);
        count++;
      }
      return count;
    },
    async findById(id) {
      const c = store.contributions.get(id);
      return c ? structuredClone(c) : null;
    },
    async listByPolicy(policyId) {
      return all()
        .filter((c) => c.policyId === policyId)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.type.localeCompare(b.type))
        .map((c) => structuredClone(c));
    },
    async latestDueDate(policyId) {
      const dates = all()
        .filter((c) => c.policyId === policyId)
        .map((c) => c.dueDate)
        .sort();
      return dates.at(-1) ?? null;
    },
    async listNeedingReminder(from, to) {
      return all().filter(
        (c) =>
          c.status === "SCHEDULED" &&
          c.reminderSentAt === null &&
          compareDates(c.dueDate, from) >= 0 &&
          compareDates(c.dueDate, to) <= 0,
      );
    },
    async markReminded(id, at) {
      const c = store.contributions.get(id);
      if (c && c.reminderSentAt === null) update(id, { reminderSentAt: at });
    },
    async listCollectable({ today, now, staleBefore, take }) {
      return all()
        .filter(
          (c) =>
            (c.status === "SCHEDULED" && compareDates(c.dueDate, today) <= 0) ||
            (c.status === "FAILED" && c.nextAttemptAt !== null && c.nextAttemptAt <= now) ||
            (c.status === "PROCESSING" && c.updatedAt < staleBefore),
        )
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
        .slice(0, take)
        .map((c) => structuredClone(c));
    },
    async claim(ids) {
      let count = 0;
      for (const id of ids) {
        const c = store.contributions.get(id);
        if (c && (c.status === "SCHEDULED" || c.status === "FAILED")) {
          update(id, {
            status: "PROCESSING",
            attemptCount: c.attemptCount + 1,
            failureReason: null,
            nextAttemptAt: null,
          });
          count++;
        }
      }
      return count;
    },
    async reclaimStale(id, staleBefore) {
      const c = store.contributions.get(id);
      if (!c || c.status !== "PROCESSING" || c.updatedAt >= staleBefore) return false;
      update(id, {});
      return true;
    },
    async markPaid(ids, { providerReference, paidAt }) {
      for (const id of ids) {
        if (store.contributions.get(id)?.status === "PROCESSING") {
          update(id, { status: "PAID", providerReference, paidAt, nextAttemptAt: null, failureReason: null });
        }
      }
    },
    async markFailed(ids, reason, nextAttemptAt = null) {
      for (const id of ids) {
        if (store.contributions.get(id)?.status === "PROCESSING") {
          update(id, { status: "FAILED", failureReason: reason, nextAttemptAt });
        }
      }
    },
    async markMissed(ids, reason) {
      for (const id of ids) {
        if (store.contributions.get(id)?.status === "PROCESSING") {
          update(id, { status: "MISSED", failureReason: reason, nextAttemptAt: null });
        }
      }
    },
    async cancelOpen(policyId, reason) {
      let count = 0;
      for (const c of all()) {
        if (c.policyId === policyId && (c.status === "SCHEDULED" || c.status === "FAILED")) {
          update(c.id, { status: "CANCELLED", failureReason: reason, nextAttemptAt: null });
          count++;
        }
      }
      return count;
    },
  };
}

function notificationRepository(store: InMemoryStore): NotificationRepository {
  return {
    async create(input) {
      store.notifications.push({ ...input, id: randomUUID(), readAt: null, createdAt: store.clock() });
    },
    async listForUser(userId, take) {
      return store.notifications
        .filter((n) => n.userId === userId)
        .reverse()
        .slice(0, take);
    },
    async countUnread(userId) {
      return store.notifications.filter((n) => n.userId === userId && n.readAt === null).length;
    },
    async markAllRead(userId, at) {
      let count = 0;
      for (const n of store.notifications) {
        if (n.userId === userId && n.readAt === null) {
          n.readAt = at;
          count++;
        }
      }
      return count;
    },
  };
}

function jobRepository(store: InMemoryStore): JobRepository {
  return {
    async enqueue(job) {
      if ([...store.jobs.values()].some((j) => j.dedupeKey === job.dedupeKey)) return false;
      const id = randomUUID();
      store.jobs.set(id, {
        id,
        type: job.type,
        payload: job.payload,
        dedupeKey: job.dedupeKey,
        status: "PENDING",
        runAt: job.runAt ?? store.clock(),
        attempts: 0,
        maxAttempts: 5,
        lastError: null,
        completedAt: null,
        lockedAt: null,
        lockedBy: null,
        createdAt: store.clock(),
      });
      return true;
    },
    async claimBatch({ workerId, now, limit, staleBefore }) {
      const runnable = [...store.jobs.values()]
        .filter(
          (j) =>
            ((j.status === "PENDING" || j.status === "FAILED") && j.runAt <= now) ||
            (j.status === "RUNNING" && j.lockedAt !== null && j.lockedAt < staleBefore),
        )
        .sort((a, b) => a.runAt.getTime() - b.runAt.getTime())
        .slice(0, limit);
      return runnable.map((j) => {
        const claimed = {
          ...j,
          status: "RUNNING" as const,
          lockedAt: now,
          lockedBy: workerId,
          attempts: j.attempts + 1,
        };
        store.jobs.set(j.id, claimed);
        return { id: j.id, type: j.type, payload: j.payload, attempts: claimed.attempts, maxAttempts: j.maxAttempts };
      });
    },
    async complete(id, at) {
      const j = store.jobs.get(id);
      if (j)
        store.jobs.set(id, {
          ...j,
          status: "SUCCEEDED",
          completedAt: at,
          lockedAt: null,
          lockedBy: null,
          lastError: null,
        });
    },
    async fail(id, error, retryAt) {
      const j = store.jobs.get(id);
      if (j) {
        store.jobs.set(id, {
          ...j,
          status: retryAt ? "FAILED" : "DEAD",
          lastError: error.slice(0, 500),
          lockedAt: null,
          lockedBy: null,
          runAt: retryAt ?? j.runAt,
        });
      }
    },
    async listRecent(take) {
      return [...store.jobs.values()].reverse().slice(0, take);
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
    jobs: jobRepository(store),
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
