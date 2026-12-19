import { isoDateToUtc, utcToIsoDate, type IsoDate } from "@/domain/calendar";
import type { Kobo } from "@/domain/money";
import type { DbClient } from "../db";
import { fromKobo, toKobo } from "./mappers";

export type PayoutStatus = "PENDING" | "PROCESSING" | "PAID" | "FAILED" | "CANCELLED";

/** The income fixed when a policy entered payout. Written once, never changed. */
export interface PayoutScheduleRecord {
  policyId: string;
  fundAtPayoutStartMinor: Kobo;
  monthlyAmountMinor: Kobo;
  incomeEscalationBps: number;
  firstPaymentDate: IsoDate;
  mortalityTable: string;
}

export interface NewPayout {
  policyId: string;
  periodStart: IsoDate;
  amountMinor: Kobo;
  idempotencyKey: string;
}

export interface PayoutRecord extends NewPayout {
  id: string;
  status: PayoutStatus;
  attemptCount: number;
  nextAttemptAt: Date | null;
  providerReference: string | null;
  failureReason: string | null;
  paidAt: Date | null;
  updatedAt: Date;
}

export interface PayoutRepository {
  createSchedule(schedule: PayoutScheduleRecord): Promise<void>;
  findSchedule(policyId: string): Promise<PayoutScheduleRecord | null>;
  /** Inserts the months not already there (unique per policy and month) and returns how many were new. */
  scheduleMany(items: NewPayout[]): Promise<number>;
  findById(id: string): Promise<PayoutRecord | null>;
  /** Oldest first. */
  listByPolicy(policyId: string): Promise<PayoutRecord[]>;
  /**
   * Work for the payer: pending or due a retry, on policies whose payouts are active; plus
   * anything stuck in PROCESSING since before `staleBefore`, whatever the policy's status,
   * because that money may already have moved.
   */
  listPayable(input: { now: Date; staleBefore: Date; take: number }): Promise<PayoutRecord[]>;
  /**
   * Atomically moves a PENDING or FAILED payout to PROCESSING and counts the attempt, only
   * while its policy is in PAYOUT_ACTIVE. Of two concurrent callers exactly one gets true.
   */
  claim(id: string): Promise<boolean>;
  /** Takes over a payout stuck in PROCESSING since before `staleBefore`, keeping its attempt number. */
  reclaimStale(id: string, staleBefore: Date): Promise<boolean>;
  markPaid(id: string, result: { providerReference: string; paidAt: Date }): Promise<void>;
  markFailed(id: string, reason: string, nextAttemptAt: Date): Promise<void>;
  /** Lets failed payouts go out on the next run, e.g. once the customer has corrected their account. */
  retrySoon(policyId: string): Promise<number>;
  /** For a policy that has ended: what was never sent no longer will be. Leaves PROCESSING alone. */
  cancelOpen(policyId: string, reason: string): Promise<number>;
  /** Payouts that failed and are waiting for another try. */
  countFailed(): Promise<number>;
}

const select = {
  id: true,
  policyId: true,
  periodStart: true,
  amountMinor: true,
  idempotencyKey: true,
  status: true,
  attemptCount: true,
  nextAttemptAt: true,
  providerReference: true,
  failureReason: true,
  paidAt: true,
  updatedAt: true,
} as const;

type Row = Omit<PayoutRecord, "amountMinor" | "periodStart"> & { amountMinor: bigint; periodStart: Date };

const toRecord = (row: Row): PayoutRecord => ({
  ...row,
  amountMinor: toKobo(row.amountMinor),
  periodStart: utcToIsoDate(row.periodStart),
});

export function prismaPayoutRepository(client: DbClient): PayoutRepository {
  return {
    async createSchedule(s) {
      await client.payoutSchedule.create({
        data: {
          policyId: s.policyId,
          fundAtPayoutStartMinor: fromKobo(s.fundAtPayoutStartMinor),
          monthlyAmountMinor: fromKobo(s.monthlyAmountMinor),
          incomeEscalationBps: s.incomeEscalationBps,
          firstPaymentDate: isoDateToUtc(s.firstPaymentDate),
          mortalityTable: s.mortalityTable,
        },
      });
    },
    async findSchedule(policyId) {
      const row = await client.payoutSchedule.findUnique({ where: { policyId } });
      return (
        row && {
          policyId: row.policyId,
          fundAtPayoutStartMinor: toKobo(row.fundAtPayoutStartMinor),
          monthlyAmountMinor: toKobo(row.monthlyAmountMinor),
          incomeEscalationBps: row.incomeEscalationBps,
          firstPaymentDate: utcToIsoDate(row.firstPaymentDate),
          mortalityTable: row.mortalityTable,
        }
      );
    },
    async scheduleMany(items) {
      if (items.length === 0) return 0;
      const { count } = await client.payout.createMany({
        data: items.map((p) => ({
          ...p,
          amountMinor: fromKobo(p.amountMinor),
          periodStart: isoDateToUtc(p.periodStart),
        })),
        skipDuplicates: true,
      });
      return count;
    },
    async findById(id) {
      const row = await client.payout.findUnique({ where: { id }, select });
      return row ? toRecord(row) : null;
    },
    async listByPolicy(policyId) {
      const rows = await client.payout.findMany({ where: { policyId }, select, orderBy: { periodStart: "asc" } });
      return rows.map(toRecord);
    },
    async listPayable({ now, staleBefore, take }) {
      const rows = await client.payout.findMany({
        where: {
          OR: [
            { status: "PENDING", policy: { status: "PAYOUT_ACTIVE" } },
            {
              status: "FAILED",
              policy: { status: "PAYOUT_ACTIVE" },
              OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
            },
            { status: "PROCESSING", updatedAt: { lt: staleBefore } },
          ],
        },
        select,
        orderBy: { periodStart: "asc" },
        take,
      });
      return rows.map(toRecord);
    },
    async claim(id) {
      const { count } = await client.payout.updateMany({
        where: { id, status: { in: ["PENDING", "FAILED"] }, policy: { status: "PAYOUT_ACTIVE" } },
        data: { status: "PROCESSING", attemptCount: { increment: 1 }, failureReason: null, nextAttemptAt: null },
      });
      return count === 1;
    },
    async reclaimStale(id, staleBefore) {
      const { count } = await client.payout.updateMany({
        where: { id, status: "PROCESSING", updatedAt: { lt: staleBefore } },
        data: { updatedAt: new Date() },
      });
      return count === 1;
    },
    async markPaid(id, { providerReference, paidAt }) {
      await client.payout.updateMany({
        where: { id, status: "PROCESSING" },
        data: { status: "PAID", providerReference, paidAt, failureReason: null, nextAttemptAt: null },
      });
    },
    async markFailed(id, reason, nextAttemptAt) {
      await client.payout.updateMany({
        where: { id, status: "PROCESSING" },
        data: { status: "FAILED", failureReason: reason, nextAttemptAt },
      });
    },
    async retrySoon(policyId) {
      const { count } = await client.payout.updateMany({
        where: { policyId, status: "FAILED" },
        data: { nextAttemptAt: null },
      });
      return count;
    },
    async cancelOpen(policyId, reason) {
      const { count } = await client.payout.updateMany({
        where: { policyId, status: { in: ["PENDING", "FAILED"] } },
        data: { status: "CANCELLED", failureReason: reason, nextAttemptAt: null },
      });
      return count;
    },
    async countFailed() {
      return client.payout.count({ where: { status: "FAILED" } });
    },
  };
}
