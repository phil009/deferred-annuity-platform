import { isoDateToUtc, utcToIsoDate, type IsoDate } from "@/domain/calendar";
import type { Kobo } from "@/domain/money";
import type { PolicyStatus } from "@/domain/policy/status";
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
  listByStatus(status: PolicyStatus, take: number): Promise<PolicyRecord[]>;
}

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
      // The WHERE on status and version makes this a compare-and-set: a concurrent change wins once.
      const { count } = await client.policy.updateMany({
        where: { id: change.id, status: change.from, version: change.expectedVersion },
        data: {
          status: change.to,
          version: { increment: 1 },
          ...(change.activatedAt ? { activatedAt: change.activatedAt } : {}),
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

    async listByStatus(status, take) {
      const rows = await client.policy.findMany({ where: { status }, include, orderBy: { createdAt: "asc" }, take });
      return rows.map(toRecord);
    },
  };
}
