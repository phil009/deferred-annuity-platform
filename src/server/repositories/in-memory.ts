import { randomUUID } from "node:crypto";
import { compareDates } from "@/domain/calendar";
import { assertTransition, POLICY_STATUSES, type PolicyStatus } from "@/domain/policy/status";
import type { AuditRecord, AuditRepository } from "./audit-repository";
import type { ContributionRecord, ContributionRepository, NewContribution } from "./contribution-repository";
import type { CustomerRecord, CustomerRepository, NewCustomer } from "./customer-repository";
import type { DocumentRecord, DocumentRepository, NewDocument } from "./document-repository";
import type { DomainEventRecord, EventRepository } from "./event-repository";
import type { Repositories, UnitOfWork } from "./index";
import type { JobRepository, JobSummary } from "./job-repository";
import type { NotificationRecord, NotificationRepository } from "./notification-repository";
import type { PayoutRecord, PayoutRepository, PayoutScheduleRecord } from "./payout-repository";
import type { PolicyRecord, PolicyRepository } from "./policy-repository";
import type { ProofOfLifeRecord, ProofOfLifeRepository } from "./proof-of-life-repository";
import type { RateRecord, RateRepository } from "./rate-repository";
import type { AppUserRecord, UserRepository } from "./user-repository";

type StoredJob = JobSummary & { dedupeKey: string; lockedAt: Date | null; lockedBy: string | null };

/**
 * In-memory repositories for fast service-level unit tests.
 * The unit of work snapshots state and restores it if the work throws,
 * mimicking a database transaction rollback. `clock` stands in for the database's
 * notion of "now" (used for updated-at timestamps), so tests can move time.
 */
/** An outbox row, with the delivery bookkeeping the Prisma table also keeps. */
export interface StoredEvent extends DomainEventRecord {
  attempts: number;
  nextAttemptAt: Date | null;
  lockedUntil: Date | null;
}

export class InMemoryStore {
  clock: () => Date = () => new Date();
  users = new Map<string, AppUserRecord>();
  audit: AuditRecord[] = [];
  customers = new Map<string, NewCustomer & { id: string }>();
  rates: RateRecord[] = [];
  policies = new Map<string, PolicyRecord>();
  statusHistory: {
    policyId: string;
    from: PolicyStatus | null;
    to: PolicyStatus;
    reason: string;
    actorId: string | null;
    at: Date;
  }[] = [];
  contributions = new Map<string, ContributionRecord>();
  notifications: NotificationRecord[] = [];
  jobs = new Map<string, StoredJob>();
  payoutSchedules = new Map<string, PayoutScheduleRecord>();
  payouts = new Map<string, PayoutRecord>();
  checks = new Map<string, ProofOfLifeRecord>();
  documents: (NewDocument & DocumentRecord)[] = [];
  events: StoredEvent[] = [];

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
      payoutSchedules: this.payoutSchedules,
      payouts: this.payouts,
      checks: this.checks,
      documents: this.documents,
      events: this.events,
    });
  }

  restore(s: ReturnType<InMemoryStore["snapshot"]>) {
    Object.assign(this, s);
  }
}

/** Rows after `afterId`, like a database cursor. */
function page<T extends { id: string }>(rows: T[], take: number, afterId?: string): T[] {
  const start = afterId ? rows.findIndex((r) => r.id === afterId) + 1 : 0;
  return rows.slice(start, start + take);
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
      const metadata = entry.metadata ?? {};
      const fromMetadata = typeof metadata.policyId === "string" ? metadata.policyId : null;
      store.audit.push({
        ...entry,
        id: randomUUID(),
        metadata,
        actorEmail: (entry.actorId && store.users.get(entry.actorId)?.email) || null,
        policyId: entry.entityType === "policy" ? entry.entityId : fromMetadata,
        createdAt: store.clock(),
      });
    },
    async list({ policyId, actionPrefix, actor, from, before, take, afterId }) {
      const matches = store.audit
        .filter((a) => policyId === undefined || a.policyId === policyId)
        .filter((a) => !actionPrefix || a.action.startsWith(actionPrefix))
        .filter((a) => {
          if (actor === "SYSTEM") return a.actorId === null;
          if (actor === "CUSTOMER") return a.actorRole === "CUSTOMER";
          return actor === undefined || (a.actorRole !== null && a.actorRole !== "CUSTOMER");
        })
        .filter((a) => (!from || a.createdAt >= from) && (!before || a.createdAt < before))
        .reverse();
      return page(matches, take, afterId);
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
        payoutAccountToken: null,
        terminatedAt: null,
        terminationReason: null,
        dateOfDeath: null,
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
      store.statusHistory.push({
        policyId: id,
        from: null,
        to: "QUOTED",
        reason: "Application submitted",
        actorId,
        at: store.clock(),
      });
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
      assertTransition(change.from, change.to);
      const p = store.policies.get(change.id);
      if (!p || p.status !== change.from || p.version !== change.expectedVersion) return null;
      const updated: PolicyRecord = {
        ...p,
        status: change.to,
        version: p.version + 1,
        activatedAt: change.activatedAt ?? p.activatedAt,
        ...(change.death
          ? {
              terminatedAt: change.death.terminatedAt,
              terminationReason: "DEATH" as const,
              dateOfDeath: change.death.dateOfDeath,
            }
          : {}),
      };
      store.policies.set(p.id, updated);
      store.statusHistory.push({
        policyId: p.id,
        from: change.from,
        to: change.to,
        reason: change.reason,
        actorId: change.actorId,
        at: store.clock(),
      });
      return structuredClone(updated);
    },
    async setPaymentMethod(id, token) {
      const p = store.policies.get(id);
      if (p) store.policies.set(id, { ...p, paymentMethodToken: token });
    },
    async setPayoutAccount(id, token) {
      const p = store.policies.get(id);
      if (p) store.policies.set(id, { ...p, payoutAccountToken: token });
    },
    async listByStatus(status, { take, afterId = "", payoutStartsBy }) {
      return [...store.policies.values()]
        .filter((p) => p.status === status && p.id > afterId)
        .filter((p) => !payoutStartsBy || p.payoutStartDate <= payoutStartsBy)
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .slice(0, take)
        .map((p) => structuredClone(p));
    },
    async lockStatus(id) {
      return store.policies.get(id)?.status ?? null;
    },
    async search({ text, status, take, afterId }) {
      const matches = [...store.policies.values()]
        .map((p) => {
          const customer = store.customers.get(p.customerId)!;
          return {
            id: p.id,
            policyNumber: p.policyNumber,
            status: p.status,
            customerName: customer.fullName,
            customerEmail: store.users.get(customer.userId)!.email,
            payoutStartDate: p.payoutStartDate,
            createdAt: p.createdAt,
          };
        })
        .filter((p) => !status || p.status === status)
        .filter(
          (p) =>
            !text ||
            [p.policyNumber, p.customerName, p.customerEmail].some((v) => v.toLowerCase().includes(text.toLowerCase())),
        )
        .reverse();
      return page(matches, take, afterId);
    },
    async findIdByNumber(policyNumber) {
      return [...store.policies.values()].find((p) => p.policyNumber === policyNumber)?.id ?? null;
    },
    async countByStatus() {
      const counts = Object.fromEntries(POLICY_STATUSES.map((s) => [s, 0])) as Record<PolicyStatus, number>;
      for (const p of store.policies.values()) counts[p.status]++;
      return counts;
    },
    async history(policyId) {
      return store.statusHistory
        .filter((h) => h.policyId === policyId)
        .map(({ from, to, reason, actorId, at }) => ({
          from,
          to,
          reason,
          actorEmail: (actorId && store.users.get(actorId)?.email) || null,
          at,
        }));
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
    async countDead() {
      return [...store.jobs.values()].filter((j) => j.status === "DEAD").length;
    },
  };
}

function payoutRepository(store: InMemoryStore): PayoutRepository {
  const all = () => [...store.payouts.values()].sort((a, b) => a.periodStart.localeCompare(b.periodStart));
  const update = (id: string, patch: Partial<PayoutRecord>) => {
    const p = store.payouts.get(id);
    if (p) store.payouts.set(id, { ...p, ...patch, updatedAt: store.clock() });
  };
  const isPaying = (p: PayoutRecord) => store.policies.get(p.policyId)?.status === "PAYOUT_ACTIVE";
  return {
    async createSchedule(schedule) {
      if (store.payoutSchedules.has(schedule.policyId)) throw new Error("unique constraint violated: policy_id");
      store.payoutSchedules.set(schedule.policyId, { ...schedule });
    },
    async findSchedule(policyId) {
      const s = store.payoutSchedules.get(policyId);
      return s ? { ...s } : null;
    },
    async scheduleMany(items) {
      let count = 0;
      for (const item of items) {
        if (all().some((p) => p.idempotencyKey === item.idempotencyKey)) continue;
        const id = randomUUID();
        store.payouts.set(id, {
          ...item,
          id,
          status: "PENDING",
          attemptCount: 0,
          nextAttemptAt: null,
          providerReference: null,
          failureReason: null,
          paidAt: null,
          updatedAt: store.clock(),
        });
        count++;
      }
      return count;
    },
    async findById(id) {
      const p = store.payouts.get(id);
      return p ? { ...p } : null;
    },
    async listByPolicy(policyId) {
      return all().filter((p) => p.policyId === policyId);
    },
    async listPayable({ now, staleBefore, take }) {
      return all()
        .filter(
          (p) =>
            (p.status === "PENDING" && isPaying(p)) ||
            (p.status === "FAILED" && isPaying(p) && (p.nextAttemptAt === null || p.nextAttemptAt <= now)) ||
            (p.status === "PROCESSING" && p.updatedAt < staleBefore),
        )
        .slice(0, take);
    },
    async claim(id) {
      const p = store.payouts.get(id);
      if (!p || !isPaying(p) || (p.status !== "PENDING" && p.status !== "FAILED")) return false;
      update(id, {
        status: "PROCESSING",
        attemptCount: p.attemptCount + 1,
        failureReason: null,
        nextAttemptAt: null,
      });
      return true;
    },
    async reclaimStale(id, staleBefore) {
      const p = store.payouts.get(id);
      if (!p || p.status !== "PROCESSING" || p.updatedAt >= staleBefore) return false;
      update(id, {});
      return true;
    },
    async markPaid(id, { providerReference, paidAt }) {
      if (store.payouts.get(id)?.status === "PROCESSING") update(id, { status: "PAID", providerReference, paidAt });
    },
    async markFailed(id, reason, nextAttemptAt) {
      if (store.payouts.get(id)?.status === "PROCESSING") {
        update(id, { status: "FAILED", failureReason: reason, nextAttemptAt });
      }
    },
    async retrySoon(policyId) {
      const failed = all().filter((p) => p.policyId === policyId && p.status === "FAILED");
      failed.forEach((p) => update(p.id, { nextAttemptAt: null }));
      return failed.length;
    },
    async cancelOpen(policyId, reason) {
      const open = all().filter((p) => p.policyId === policyId && (p.status === "PENDING" || p.status === "FAILED"));
      open.forEach((p) => update(p.id, { status: "CANCELLED", failureReason: reason, nextAttemptAt: null }));
      return open.length;
    },
    async countFailed() {
      return all().filter((p) => p.status === "FAILED").length;
    },
  };
}

function proofOfLifeRepository(store: InMemoryStore): ProofOfLifeRepository {
  const all = () => [...store.checks.values()].map((c) => ({ ...c }));
  const awaitingReview = (c: ProofOfLifeRecord) =>
    c.status === "SUBMITTED" && store.policies.get(c.policyId)?.status !== "TERMINATED";
  const unanswered = (c: ProofOfLifeRecord) => c.status === "DUE" || c.status === "REJECTED";
  return {
    async open({ policyId, dueDate, graceEndsOn }) {
      if (all().some((c) => c.policyId === policyId && c.dueDate === dueDate)) return false;
      const id = randomUUID();
      store.checks.set(id, {
        id,
        policyId,
        dueDate,
        graceEndsOn,
        status: "DUE",
        submittedAt: null,
        reviewedById: null,
        reviewedAt: null,
        reviewNote: null,
        reminderSentAt: null,
      });
      return true;
    },
    async findById(id) {
      const c = store.checks.get(id);
      return c ? { ...c } : null;
    },
    async listByPolicy(policyId) {
      return all()
        .filter((c) => c.policyId === policyId)
        .sort((a, b) => b.dueDate.localeCompare(a.dueDate));
    },
    async listSubmitted(take) {
      return all()
        .filter(awaitingReview)
        .sort((a, b) => a.submittedAt!.getTime() - b.submittedAt!.getTime())
        .slice(0, take);
    },
    async countSubmitted() {
      return all().filter(awaitingReview).length;
    },
    async listNeedingReminder(today) {
      return all().filter(
        (c) => unanswered(c) && c.reminderSentAt === null && c.dueDate <= today && c.graceEndsOn >= today,
      );
    },
    async listPastGrace(today) {
      return all().filter(
        (c) => unanswered(c) && c.graceEndsOn < today && store.policies.get(c.policyId)?.status === "PAYOUT_ACTIVE",
      );
    },
    async markReminded(id, at) {
      const c = store.checks.get(id);
      if (c && c.reminderSentAt === null) store.checks.set(id, { ...c, reminderSentAt: at });
    },
    async change({ id, from, to, submittedAt, graceEndsOn, review }) {
      const c = store.checks.get(id);
      if (!c || !from.includes(c.status)) return false;
      store.checks.set(id, {
        ...c,
        status: to,
        ...(submittedAt ? { submittedAt } : {}),
        ...(graceEndsOn ? { graceEndsOn } : {}),
        ...review,
      });
      return true;
    },
  };
}

function documentRepository(store: InMemoryStore): DocumentRepository {
  return {
    async create(input) {
      if (store.documents.some((d) => d.storageKey === input.storageKey)) throw new Error("unique constraint violated");
      store.documents.push({ ...input, id: randomUUID(), createdAt: store.clock() });
    },
    async findById(id) {
      return store.documents.find((d) => d.id === id) ?? null;
    },
    async listByCheck(checkId) {
      return store.documents.filter((d) => d.proofOfLifeCheckId === checkId).reverse();
    },
  };
}

function eventRepository(store: InMemoryStore): EventRepository {
  return {
    async append(event) {
      if (
        event.type === "ClaimRaised" &&
        store.events.some((e) => e.type === event.type && e.policyId === event.policyId)
      ) {
        throw new Error("unique constraint violated: one claim per policy");
      }
      store.events.push({
        ...event,
        id: randomUUID(),
        occurredAt: store.clock(),
        publishedAt: null,
        failedAt: null,
        lastError: null,
        attempts: 0,
        nextAttemptAt: null,
        lockedUntil: null,
      });
    },
    async listByPolicy(policyId) {
      return store.events.filter((e) => e.policyId === policyId).map(eventRecord);
    },
    async claimUndelivered({ now, limit, holdUntil }) {
      const due = store.events.filter(
        (e) =>
          !e.publishedAt &&
          !e.failedAt &&
          (!e.nextAttemptAt || e.nextAttemptAt <= now) &&
          (!e.lockedUntil || e.lockedUntil <= now),
      );
      return due.slice(0, limit).map((e) => {
        e.lockedUntil = holdUntil;
        e.attempts++;
        return { ...eventRecord(e), attempts: e.attempts };
      });
    },
    async markDelivered(id, at) {
      const e = undelivered(store, id);
      if (e) Object.assign(e, { publishedAt: at, lockedUntil: null, nextAttemptAt: null, lastError: null });
    },
    async scheduleRetry(id, { retryAt, error }) {
      const e = undelivered(store, id);
      if (e) Object.assign(e, { nextAttemptAt: retryAt, lockedUntil: null, lastError: error });
    },
    async markRejected(id, { at, error }) {
      const e = undelivered(store, id);
      if (e) Object.assign(e, { failedAt: at, lockedUntil: null, nextAttemptAt: null, lastError: error });
    },
  };
}

const undelivered = (store: InMemoryStore, id: string) => store.events.find((e) => e.id === id && !e.publishedAt);

/** A copy without the delivery bookkeeping, as the Prisma repository returns it. */
function eventRecord(e: StoredEvent): DomainEventRecord {
  const { id, type, policyId, payload, occurredAt, publishedAt, failedAt, lastError } = structuredClone(e);
  return { id, type, policyId, payload, occurredAt, publishedAt, failedAt, lastError };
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
    payouts: payoutRepository(store),
    proofOfLife: proofOfLifeRepository(store),
    documents: documentRepository(store),
    events: eventRepository(store),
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
