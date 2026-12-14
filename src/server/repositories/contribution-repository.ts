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
  idempotencyKey: string;
  providerReference: string | null;
  failureReason: string | null;
  paidAt: Date | null;
}

export interface NewContribution {
  policyId: string;
  type: ContributionType;
  amountMinor: Kobo;
  dueDate: IsoDate;
  idempotencyKey: string;
}

export interface ContributionRepository {
  createMany(items: NewContribution[]): Promise<void>;
  listByPolicy(policyId: string): Promise<ContributionRecord[]>;
  /**
   * Atomically moves contributions that are SCHEDULED or FAILED to PROCESSING and counts
   * the attempt. Returns how many this caller claimed: a concurrent caller claims none,
   * so the same money can never be collected twice.
   */
  claim(ids: string[]): Promise<number>;
  markPaid(ids: string[], result: { providerReference: string; paidAt: Date }): Promise<void>;
  markFailed(ids: string[], reason: string): Promise<void>;
}

const select = {
  id: true,
  policyId: true,
  type: true,
  amountMinor: true,
  dueDate: true,
  status: true,
  attemptCount: true,
  idempotencyKey: true,
  providerReference: true,
  failureReason: true,
  paidAt: true,
} as const;

type Row = Omit<ContributionRecord, "amountMinor" | "dueDate"> & { amountMinor: bigint; dueDate: Date };

const toRecord = (row: Row): ContributionRecord => ({
  ...row,
  amountMinor: toKobo(row.amountMinor),
  dueDate: utcToIsoDate(row.dueDate),
});

export function prismaContributionRepository(client: DbClient): ContributionRepository {
  return {
    async createMany(items) {
      await client.contribution.createMany({
        data: items.map((c) => ({ ...c, amountMinor: fromKobo(c.amountMinor), dueDate: isoDateToUtc(c.dueDate) })),
      });
    },
    async listByPolicy(policyId) {
      const rows = await client.contribution.findMany({ where: { policyId }, select, orderBy: { dueDate: "asc" } });
      return rows.map(toRecord);
    },
    async claim(ids) {
      const { count } = await client.contribution.updateMany({
        where: { id: { in: ids }, status: { in: ["SCHEDULED", "FAILED"] } },
        data: { status: "PROCESSING", attemptCount: { increment: 1 }, failureReason: null },
      });
      return count;
    },
    async markPaid(ids, { providerReference, paidAt }) {
      await client.contribution.updateMany({
        where: { id: { in: ids }, status: "PROCESSING" },
        data: { status: "PAID", providerReference, paidAt, nextAttemptAt: null },
      });
    },
    async markFailed(ids, reason) {
      await client.contribution.updateMany({
        where: { id: { in: ids }, status: "PROCESSING" },
        data: { status: "FAILED", failureReason: reason },
      });
    },
  };
}
