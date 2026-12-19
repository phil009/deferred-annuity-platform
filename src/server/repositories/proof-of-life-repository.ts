import { isoDateToUtc, utcToIsoDate, type IsoDate } from "@/domain/calendar";
import type { DbClient } from "../db";

export type ProofOfLifeStatus = "DUE" | "SUBMITTED" | "APPROVED" | "REJECTED" | "MISSED";

export interface ProofOfLifeRecord {
  id: string;
  policyId: string;
  dueDate: IsoDate;
  graceEndsOn: IsoDate;
  status: ProofOfLifeStatus;
  submittedAt: Date | null;
  reviewedById: string | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  reminderSentAt: Date | null;
}

export interface ProofOfLifeChange {
  id: string;
  /** The change only applies while the check is in one of these states: a compare-and-set. */
  from: ProofOfLifeStatus[];
  to: ProofOfLifeStatus;
  submittedAt?: Date;
  graceEndsOn?: IsoDate;
  review?: { reviewedById: string; reviewedAt: Date; reviewNote: string | null };
}

export interface ProofOfLifeRepository {
  /** Returns false when the policy already has a check for this due date. */
  open(check: { policyId: string; dueDate: IsoDate; graceEndsOn: IsoDate }): Promise<boolean>;
  findById(id: string): Promise<ProofOfLifeRecord | null>;
  /** Newest due date first. */
  listByPolicy(policyId: string): Promise<ProofOfLifeRecord[]>;
  /** The review queue, longest waiting first. Leaves out policies that have ended. */
  listSubmitted(take: number): Promise<ProofOfLifeRecord[]>;
  countSubmitted(): Promise<number>;
  /** Due, unanswered, still within grace, and not yet reminded. */
  listNeedingReminder(today: IsoDate): Promise<ProofOfLifeRecord[]>;
  /** Unanswered after the grace period, on policies still paying out. */
  listPastGrace(today: IsoDate): Promise<ProofOfLifeRecord[]>;
  markReminded(id: string, at: Date): Promise<void>;
  /** Returns false when the check was no longer in a `from` state: someone else acted first. */
  change(change: ProofOfLifeChange): Promise<boolean>;
}

const select = {
  id: true,
  policyId: true,
  dueDate: true,
  graceEndsOn: true,
  status: true,
  submittedAt: true,
  reviewedById: true,
  reviewedAt: true,
  reviewNote: true,
  reminderSentAt: true,
} as const;

const awaitingReview = { status: "SUBMITTED", policy: { status: { not: "TERMINATED" } } } as const;

type Row = Omit<ProofOfLifeRecord, "dueDate" | "graceEndsOn"> & { dueDate: Date; graceEndsOn: Date };

const toRecord = (row: Row): ProofOfLifeRecord => ({
  ...row,
  dueDate: utcToIsoDate(row.dueDate),
  graceEndsOn: utcToIsoDate(row.graceEndsOn),
});

export function prismaProofOfLifeRepository(client: DbClient): ProofOfLifeRepository {
  return {
    async open({ policyId, dueDate, graceEndsOn }) {
      const { count } = await client.proofOfLifeCheck.createMany({
        data: [{ policyId, dueDate: isoDateToUtc(dueDate), graceEndsOn: isoDateToUtc(graceEndsOn) }],
        skipDuplicates: true,
      });
      return count === 1;
    },
    async findById(id) {
      const row = await client.proofOfLifeCheck.findUnique({ where: { id }, select });
      return row ? toRecord(row) : null;
    },
    async listByPolicy(policyId) {
      const rows = await client.proofOfLifeCheck.findMany({
        where: { policyId },
        select,
        orderBy: { dueDate: "desc" },
      });
      return rows.map(toRecord);
    },
    async listSubmitted(take) {
      const rows = await client.proofOfLifeCheck.findMany({
        where: awaitingReview,
        select,
        orderBy: { submittedAt: "asc" },
        take,
      });
      return rows.map(toRecord);
    },
    async countSubmitted() {
      return client.proofOfLifeCheck.count({ where: awaitingReview });
    },
    async listNeedingReminder(today) {
      const day = isoDateToUtc(today);
      const rows = await client.proofOfLifeCheck.findMany({
        where: {
          status: { in: ["DUE", "REJECTED"] },
          reminderSentAt: null,
          dueDate: { lte: day },
          graceEndsOn: { gte: day },
        },
        select,
        take: 500,
      });
      return rows.map(toRecord);
    },
    async listPastGrace(today) {
      const rows = await client.proofOfLifeCheck.findMany({
        where: {
          status: { in: ["DUE", "REJECTED"] },
          graceEndsOn: { lt: isoDateToUtc(today) },
          policy: { status: "PAYOUT_ACTIVE" },
        },
        select,
        take: 500,
      });
      return rows.map(toRecord);
    },
    async markReminded(id, at) {
      await client.proofOfLifeCheck.updateMany({ where: { id, reminderSentAt: null }, data: { reminderSentAt: at } });
    },
    async change({ id, from, to, submittedAt, graceEndsOn, review }) {
      const { count } = await client.proofOfLifeCheck.updateMany({
        where: { id, status: { in: from } },
        data: {
          status: to,
          ...(submittedAt ? { submittedAt } : {}),
          ...(graceEndsOn ? { graceEndsOn: isoDateToUtc(graceEndsOn) } : {}),
          ...review,
        },
      });
      return count === 1;
    },
  };
}
