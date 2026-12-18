import { isoDateToUtc, utcToIsoDate, type IsoDate } from "@/domain/calendar";
import type { Kobo } from "@/domain/money";
import type { DbClient } from "../db";
import { fromKobo, toKobo } from "./mappers";

export type ContributionType = "LUMP_SUM" | "MONTHLY";
export type ContributionStatus = "SCHEDULED" | "PROCESSING" | "PAID" | "FAILED" | "MISSED" | "CANCELLED";

export interface ContributionRecord {
  id: string;
  policyId: string;
  type: ContributionType;
  amountMinor: Kobo;
  dueDate: IsoDate;
  status: ContributionStatus;
  attemptCount: number;
  nextAttemptAt: Date | null;
  idempotencyKey: string;
  providerReference: string | null;
  failureReason: string | null;
  paidAt: Date | null;
  reminderSentAt: Date | null;
  updatedAt: Date;
}

export interface NewContribution {
  policyId: string;
  type: ContributionType;
  amountMinor: Kobo;
  dueDate: IsoDate;
  idempotencyKey: string;
}

export interface ContributionRepository {
  /** Fails if any idempotency key already exists. */
  createMany(items: NewContribution[]): Promise<void>;
  /** Inserts the ones not already scheduled (by idempotency key) and returns how many were new. */
  scheduleMany(items: NewContribution[]): Promise<number>;
  findById(id: string): Promise<ContributionRecord | null>;
  listByPolicy(policyId: string): Promise<ContributionRecord[]>;
  latestDueDate(policyId: string): Promise<IsoDate | null>;
  /** Scheduled contributions due in [from, to] that have not had a reminder. */
  listNeedingReminder(from: IsoDate, to: IsoDate): Promise<ContributionRecord[]>;
  markReminded(id: string, at: Date): Promise<void>;
  /**
   * Work for the collector: scheduled and due, failed and due a retry, or stuck in
   * PROCESSING since before `staleBefore` (the outcome of that charge is unknown).
   */
  listCollectable(input: { today: IsoDate; now: Date; staleBefore: Date; take: number }): Promise<ContributionRecord[]>;
  /**
   * Atomically moves contributions that are SCHEDULED or FAILED to PROCESSING and counts
   * the attempt. Returns how many this caller claimed: a concurrent caller claims none,
   * so the same money can never be collected twice.
   */
  claim(ids: string[]): Promise<number>;
  /** Takes over a PROCESSING contribution untouched since `staleBefore`, keeping its attempt number. */
  reclaimStale(id: string, staleBefore: Date): Promise<boolean>;
  markPaid(ids: string[], result: { providerReference: string; paidAt: Date }): Promise<void>;
  markFailed(ids: string[], reason: string, nextAttemptAt?: Date | null): Promise<void>;
  markMissed(ids: string[], reason: string): Promise<void>;
  /** For contributions that can no longer be collected, e.g. on a terminated policy. */
  cancelOpen(policyId: string, reason: string): Promise<number>;
}

const select = {
  id: true,
  policyId: true,
  type: true,
  amountMinor: true,
  dueDate: true,
  status: true,
  attemptCount: true,
  nextAttemptAt: true,
  idempotencyKey: true,
  providerReference: true,
  failureReason: true,
  paidAt: true,
  reminderSentAt: true,
  updatedAt: true,
} as const;

type Row = Omit<ContributionRecord, "amountMinor" | "dueDate"> & { amountMinor: bigint; dueDate: Date };

const toRecord = (row: Row): ContributionRecord => ({
  ...row,
  amountMinor: toKobo(row.amountMinor),
  dueDate: utcToIsoDate(row.dueDate),
});

const toData = (c: NewContribution) => ({
  ...c,
  amountMinor: fromKobo(c.amountMinor),
  dueDate: isoDateToUtc(c.dueDate),
});

export function prismaContributionRepository(client: DbClient): ContributionRepository {
  return {
    async createMany(items) {
      await client.contribution.createMany({ data: items.map(toData) });
    },
    async scheduleMany(items) {
      if (items.length === 0) return 0;
      const { count } = await client.contribution.createMany({ data: items.map(toData), skipDuplicates: true });
      return count;
    },
    async findById(id) {
      const row = await client.contribution.findUnique({ where: { id }, select });
      return row ? toRecord(row) : null;
    },
    async listByPolicy(policyId) {
      const rows = await client.contribution.findMany({
        where: { policyId },
        select,
        orderBy: [{ dueDate: "asc" }, { type: "asc" }],
      });
      return rows.map(toRecord);
    },
    async latestDueDate(policyId) {
      const row = await client.contribution.findFirst({
        where: { policyId },
        orderBy: { dueDate: "desc" },
        select: { dueDate: true },
      });
      return row ? utcToIsoDate(row.dueDate) : null;
    },
    async listNeedingReminder(from, to) {
      const rows = await client.contribution.findMany({
        where: {
          status: "SCHEDULED",
          reminderSentAt: null,
          dueDate: { gte: isoDateToUtc(from), lte: isoDateToUtc(to) },
        },
        select,
        take: 500,
      });
      return rows.map(toRecord);
    },
    async markReminded(id, at) {
      await client.contribution.updateMany({ where: { id, reminderSentAt: null }, data: { reminderSentAt: at } });
    },
    async listCollectable({ today, now, staleBefore, take }) {
      const rows = await client.contribution.findMany({
        where: {
          OR: [
            { status: "SCHEDULED", dueDate: { lte: isoDateToUtc(today) } },
            { status: "FAILED", nextAttemptAt: { lte: now } },
            { status: "PROCESSING", updatedAt: { lt: staleBefore } },
          ],
        },
        select,
        orderBy: { dueDate: "asc" },
        take,
      });
      return rows.map(toRecord);
    },
    async claim(ids) {
      const { count } = await client.contribution.updateMany({
        where: { id: { in: ids }, status: { in: ["SCHEDULED", "FAILED"] } },
        data: { status: "PROCESSING", attemptCount: { increment: 1 }, failureReason: null, nextAttemptAt: null },
      });
      return count;
    },
    async reclaimStale(id, staleBefore) {
      const { count } = await client.contribution.updateMany({
        where: { id, status: "PROCESSING", updatedAt: { lt: staleBefore } },
        data: { updatedAt: new Date() },
      });
      return count === 1;
    },
    async markPaid(ids, { providerReference, paidAt }) {
      await client.contribution.updateMany({
        where: { id: { in: ids }, status: "PROCESSING" },
        data: { status: "PAID", providerReference, paidAt, nextAttemptAt: null, failureReason: null },
      });
    },
    async markFailed(ids, reason, nextAttemptAt = null) {
      await client.contribution.updateMany({
        where: { id: { in: ids }, status: "PROCESSING" },
        data: { status: "FAILED", failureReason: reason, nextAttemptAt },
      });
    },
    async markMissed(ids, reason) {
      await client.contribution.updateMany({
        where: { id: { in: ids }, status: "PROCESSING" },
        data: { status: "MISSED", failureReason: reason, nextAttemptAt: null },
      });
    },
    async cancelOpen(policyId, reason) {
      const { count } = await client.contribution.updateMany({
        where: { policyId, status: { in: ["SCHEDULED", "FAILED"] } },
        data: { status: "CANCELLED", failureReason: reason, nextAttemptAt: null },
      });
      return count;
    },
  };
}
