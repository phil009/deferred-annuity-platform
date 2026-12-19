import { isoDateToUtc, utcToIsoDate, type IsoDate } from "@/domain/calendar";
import type { Kobo } from "@/domain/money";
import { assertTransition, POLICY_STATUSES, type PolicyStatus } from "@/domain/policy/status";
import type { DbClient } from "../db";
import { fromKobo, toKobo } from "./mappers";

export interface BeneficiaryInput {
  fullName: string;
  relationship: string;
  phone: string | null;
  /** Share in basis points; a policy's shares sum to 10,000. */
  shareBps: number;
}

export interface QuoteSnapshot {
  id: string;
  dateOfBirth: IsoDate;
  projectedFundMinor: Kobo;
  projectedMonthlyIncomeMinor: Kobo;
  mortalityTable: string;
  expiresAt: Date;
}

export type TerminationReason = "DEATH" | "CANCELLED_UNPAID";

export interface PolicyRecord {
  id: string;
  policyNumber: string;
  customerId: string;
  status: PolicyStatus;
  lumpSumMinor: Kobo;
  monthlyContributionMinor: Kobo;
  guaranteedRateBps: number;
  incomeEscalationBps: number;
  payoutStartDate: IsoDate;
  contributionDay: number;
  activatedAt: Date | null;
  /** Token for the recurring payment mandate. Never sent to the browser. */
  paymentMethodToken: string | null;
  /** Token for the bank account income is paid into. Never sent to the browser. */
  payoutAccountToken: string | null;
  terminatedAt: Date | null;
  terminationReason: TerminationReason | null;
  dateOfDeath: IsoDate | null;
  version: number;
  createdAt: Date;
  quote: QuoteSnapshot | null;
  beneficiaries: (BeneficiaryInput & { id: string })[];
}

export interface NewQuotedPolicy {
  policyNumber: string;
  customerId: string;
  lumpSumMinor: Kobo;
  monthlyContributionMinor: Kobo;
  guaranteedRateBps: number;
  incomeEscalationBps: number;
  payoutStartDate: IsoDate;
  contributionDay: number;
  quote: Omit<QuoteSnapshot, "id"> & {
    lumpSumMinor: Kobo;
    monthlyContributionMinor: Kobo;
    payoutStartDate: IsoDate;
    guaranteedRateBps: number;
    incomeEscalationBps: number;
  };
  beneficiaries: BeneficiaryInput[];
  actorId: string;
}

export interface StatusChange {
  id: string;
  /** Optimistic lock: the change only applies if nobody else changed the policy since it was read. */
  expectedVersion: number;
  from: PolicyStatus;
  to: PolicyStatus;
  reason: string;
  /** Null for system changes (scheduled jobs). */
  actorId: string | null;
  activatedAt?: Date;
  payoutStartedAt?: Date;
  /** Set when a reported death ends the policy. */
  death?: { terminatedAt: Date; dateOfDeath: IsoDate; reportedById: string };
}

export interface PolicySearch {
  /** Part of a policy number, customer name or email, in any letter case. */
  text?: string;
  status?: PolicyStatus;
  take: number;
  /** The last id of the previous page. */
  afterId?: string;
}

export interface PolicyListItem {
  id: string;
  policyNumber: string;
  status: PolicyStatus;
  customerName: string;
  customerEmail: string;
  payoutStartDate: IsoDate;
  createdAt: Date;
}

export interface StatusHistoryEntry {
  from: PolicyStatus | null;
  to: PolicyStatus;
  reason: string;
  /** Null for system changes. */
  actorEmail: string | null;
  at: Date;
}

export interface PolicyPage {
  take: number;
  /** The last id of the previous page. */
  afterId?: string;
  /** Only policies whose income starts on or before this day. */
  payoutStartsBy?: IsoDate;
}

export interface PolicyRepository {
  /** Saves the quote, the policy in QUOTED status, its beneficiaries and the first status-history row. */
  createQuoted(input: NewQuotedPolicy): Promise<PolicyRecord>;
  findById(id: string): Promise<PolicyRecord | null>;
  listByCustomer(customerId: string): Promise<PolicyRecord[]>;
  /** Quoted or pending-payment policies: unfinished applications. */
  countOpenApplications(customerId: string): Promise<number>;
  /** Returns null when the version no longer matches: someone else changed the policy first. */
  changeStatus(change: StatusChange): Promise<PolicyRecord | null>;
  setPaymentMethod(id: string, token: string): Promise<void>;
  setPayoutAccount(id: string, token: string): Promise<void>;
  /** One page, in id order. Services use `policiesByStatus` to walk every page. */
  listByStatus(status: PolicyStatus, page: PolicyPage): Promise<PolicyRecord[]>;
  /**
   * Reads the status and holds the policy's row until the transaction ends. For recording a
   * payment's result: it and a death report then happen one after the other, never half and half.
   */
  lockStatus(id: string): Promise<PolicyStatus | null>;
  /** Newest first. */
  search(query: PolicySearch): Promise<PolicyListItem[]>;
  findIdByNumber(policyNumber: string): Promise<string | null>;
  countByStatus(): Promise<Record<PolicyStatus, number>>;
  /** Oldest first. */
  history(id: string): Promise<StatusHistoryEntry[]>;
}

/** `%` and `_` are wildcards in SQL LIKE; a search for them should find only those characters. */
const escapeLike = (text: string) => text.replace(/[\\%_]/g, "\\$&");

const include = {
  quote: {
    select: {
      id: true,
      dateOfBirth: true,
      projectedFundMinor: true,
      projectedMonthlyIncomeMinor: true,
      mortalityTable: true,
      expiresAt: true,
    },
  },
  beneficiaries: {
    select: { id: true, fullName: true, relationship: true, phone: true, shareBps: true },
    orderBy: { createdAt: "asc" },
  },
} as const;

type Row = {
  id: string;
  policyNumber: string;
  customerId: string;
  status: PolicyStatus;
  lumpSumMinor: bigint;
  monthlyContributionMinor: bigint;
  guaranteedRateBps: number;
  incomeEscalationBps: number;
  payoutStartDate: Date;
  contributionDay: number;
  activatedAt: Date | null;
  paymentMethodToken: string | null;
  payoutAccountToken: string | null;
  terminatedAt: Date | null;
  terminationReason: TerminationReason | null;
  dateOfDeath: Date | null;
  version: number;
  createdAt: Date;
  quote: {
    id: string;
    dateOfBirth: Date;
    projectedFundMinor: bigint;
    projectedMonthlyIncomeMinor: bigint;
    mortalityTable: string;
    expiresAt: Date;
  } | null;
  beneficiaries: (BeneficiaryInput & { id: string })[];
};

function toRecord(row: Row): PolicyRecord {
  return {
    id: row.id,
    policyNumber: row.policyNumber,
    customerId: row.customerId,
    status: row.status,
    lumpSumMinor: toKobo(row.lumpSumMinor),
    monthlyContributionMinor: toKobo(row.monthlyContributionMinor),
    guaranteedRateBps: row.guaranteedRateBps,
    incomeEscalationBps: row.incomeEscalationBps,
    payoutStartDate: utcToIsoDate(row.payoutStartDate),
    contributionDay: row.contributionDay,
    activatedAt: row.activatedAt,
    paymentMethodToken: row.paymentMethodToken,
    payoutAccountToken: row.payoutAccountToken,
    terminatedAt: row.terminatedAt,
    terminationReason: row.terminationReason,
    dateOfDeath: row.dateOfDeath && utcToIsoDate(row.dateOfDeath),
    version: row.version,
    createdAt: row.createdAt,
    quote: row.quote && {
      id: row.quote.id,
      dateOfBirth: utcToIsoDate(row.quote.dateOfBirth),
      projectedFundMinor: toKobo(row.quote.projectedFundMinor),
      projectedMonthlyIncomeMinor: toKobo(row.quote.projectedMonthlyIncomeMinor),
      mortalityTable: row.quote.mortalityTable,
      expiresAt: row.quote.expiresAt,
    },
    beneficiaries: row.beneficiaries,
  };
}

export function prismaPolicyRepository(client: DbClient): PolicyRepository {
  return {
    async createQuoted(input) {
      const q = input.quote;
      const quote = await client.quote.create({
        data: {
          customerId: input.customerId,
          dateOfBirth: isoDateToUtc(q.dateOfBirth),
          lumpSumMinor: fromKobo(q.lumpSumMinor),
          monthlyContributionMinor: fromKobo(q.monthlyContributionMinor),
          payoutStartDate: isoDateToUtc(q.payoutStartDate),
          guaranteedRateBps: q.guaranteedRateBps,
          incomeEscalationBps: q.incomeEscalationBps,
          projectedFundMinor: fromKobo(q.projectedFundMinor),
          projectedMonthlyIncomeMinor: fromKobo(q.projectedMonthlyIncomeMinor),
          mortalityTable: q.mortalityTable,
          expiresAt: q.expiresAt,
        },
        select: { id: true },
      });
      const row = await client.policy.create({
        data: {
          policyNumber: input.policyNumber,
          customerId: input.customerId,
          quoteId: quote.id,
          status: "QUOTED",
          lumpSumMinor: fromKobo(input.lumpSumMinor),
          monthlyContributionMinor: fromKobo(input.monthlyContributionMinor),
          guaranteedRateBps: input.guaranteedRateBps,
          incomeEscalationBps: input.incomeEscalationBps,
          payoutStartDate: isoDateToUtc(input.payoutStartDate),
          contributionDay: input.contributionDay,
          beneficiaries: { create: input.beneficiaries },
          statusHistory: {
            create: { fromStatus: null, toStatus: "QUOTED", reason: "Application submitted", actorId: input.actorId },
          },
        },
        include,
      });
      return toRecord(row);
    },

    async findById(id) {
      const row = await client.policy.findUnique({ where: { id }, include });
      return row ? toRecord(row) : null;
    },

    async listByCustomer(customerId) {
      const rows = await client.policy.findMany({ where: { customerId }, include, orderBy: { createdAt: "desc" } });
      return rows.map(toRecord);
    },

    async countOpenApplications(customerId) {
      return client.policy.count({ where: { customerId, status: { in: ["QUOTED", "PENDING_PAYMENT"] } } });
    },

    async changeStatus(change) {
      assertTransition(change.from, change.to);
      // The WHERE on status and version makes this a compare-and-set: a concurrent change wins once.
      const { count } = await client.policy.updateMany({
        where: { id: change.id, status: change.from, version: change.expectedVersion },
        data: {
          status: change.to,
          version: { increment: 1 },
          ...(change.activatedAt ? { activatedAt: change.activatedAt } : {}),
          ...(change.payoutStartedAt ? { payoutStartedAt: change.payoutStartedAt } : {}),
          ...(change.death
            ? {
                terminatedAt: change.death.terminatedAt,
                terminationReason: "DEATH",
                dateOfDeath: isoDateToUtc(change.death.dateOfDeath),
                deathReportedById: change.death.reportedById,
              }
            : {}),
        },
      });
      if (count === 0) return null;
      await client.policyStatusHistory.create({
        data: {
          policyId: change.id,
          fromStatus: change.from,
          toStatus: change.to,
          reason: change.reason,
          actorId: change.actorId,
        },
      });
      const row = await client.policy.findUniqueOrThrow({ where: { id: change.id }, include });
      return toRecord(row);
    },

    async setPaymentMethod(id, token) {
      await client.policy.update({ where: { id }, data: { paymentMethodToken: token } });
    },

    async setPayoutAccount(id, token) {
      await client.policy.update({ where: { id }, data: { payoutAccountToken: token } });
    },

    async listByStatus(status, { take, afterId, payoutStartsBy }) {
      const rows = await client.policy.findMany({
        where: {
          status,
          ...(afterId ? { id: { gt: afterId } } : {}),
          ...(payoutStartsBy ? { payoutStartDate: { lte: isoDateToUtc(payoutStartsBy) } } : {}),
        },
        include,
        orderBy: { id: "asc" },
        take,
      });
      return rows.map(toRecord);
    },

    async lockStatus(id) {
      const rows = await client.$queryRaw<{ status: PolicyStatus }[]>`
        SELECT status::text AS status FROM policies WHERE id = ${id}::uuid FOR UPDATE`;
      return rows[0]?.status ?? null;
    },

    async search({ text, status, take, afterId }) {
      const contains = text ? { contains: escapeLike(text), mode: "insensitive" as const } : null;
      const rows = await client.policy.findMany({
        where: {
          status,
          ...(afterId ? { id: { lt: afterId } } : {}),
          ...(contains
            ? {
                OR: [
                  { policyNumber: contains },
                  { customer: { fullName: contains } },
                  { customer: { user: { email: contains } } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          policyNumber: true,
          status: true,
          payoutStartDate: true,
          createdAt: true,
          customer: { select: { fullName: true, user: { select: { email: true } } } },
        },
        orderBy: { id: "desc" }, // ids are time-ordered (UUID v7)
        take,
      });
      return rows.map(({ customer, payoutStartDate, ...p }) => ({
        ...p,
        payoutStartDate: utcToIsoDate(payoutStartDate),
        customerName: customer.fullName,
        customerEmail: customer.user.email,
      }));
    },

    async findIdByNumber(policyNumber) {
      const row = await client.policy.findUnique({ where: { policyNumber }, select: { id: true } });
      return row?.id ?? null;
    },

    async countByStatus() {
      const rows = await client.policy.groupBy({ by: ["status"], _count: true });
      const counts = Object.fromEntries(POLICY_STATUSES.map((s) => [s, 0])) as Record<PolicyStatus, number>;
      for (const row of rows) counts[row.status] = row._count;
      return counts;
    },

    async history(policyId) {
      const rows = await client.policyStatusHistory.findMany({
        where: { policyId },
        include: { actor: { select: { email: true } } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      return rows.map((h) => ({
        from: h.fromStatus,
        to: h.toStatus,
        reason: h.reason,
        actorEmail: h.actor?.email ?? null,
        at: h.createdAt,
      }));
    },
  };
}
