import type { Prisma } from "@/generated/prisma/client";
import type { DbClient } from "../db";

export type JobStatus = "PENDING" | "RUNNING" | "SUCCEEDED" | "FAILED" | "DEAD";

export interface JobRecord {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  /** Including the current run. */
  attempts: number;
  maxAttempts: number;
}

export interface JobSummary extends JobRecord {
  status: JobStatus;
  runAt: Date;
  lastError: string | null;
  completedAt: Date | null;
  createdAt: Date;
}

export interface NewJob {
  type: string;
  payload: Record<string, unknown>;
  /** The same unit of work is only ever enqueued once. */
  dedupeKey: string;
  runAt?: Date;
}

export interface JobRepository {
  /** Returns false when a job with this dedupe key already exists. */
  enqueue(job: NewJob): Promise<boolean>;
  /**
   * Claims up to `limit` runnable jobs for this worker. Uses FOR UPDATE SKIP LOCKED, so
   * workers running at the same time never claim the same job. Jobs RUNNING since before
   * `staleBefore` (their worker died) are claimed again.
   */
  claimBatch(input: { workerId: string; now: Date; limit: number; staleBefore: Date }): Promise<JobRecord[]>;
  complete(id: string, at: Date): Promise<void>;
  /** `retryAt` null marks the job DEAD: no more attempts. */
  fail(id: string, error: string, retryAt: Date | null): Promise<void>;
  listRecent(take: number): Promise<JobSummary[]>;
  /** Jobs that used up their attempts and need a person. */
  countDead(): Promise<number>;
}

export function prismaJobRepository(client: DbClient): JobRepository {
  return {
    async enqueue(job) {
      const { count } = await client.job.createMany({
        data: [
          {
            type: job.type,
            payload: job.payload as Prisma.InputJsonValue,
            dedupeKey: job.dedupeKey,
            runAt: job.runAt ?? new Date(),
          },
        ],
        skipDuplicates: true,
      });
      return count === 1;
    },

    async claimBatch({ workerId, now, limit, staleBefore }) {
      // One statement: pick, lock and mark. SKIP LOCKED makes concurrent workers take disjoint rows.
      const rows = await client.$queryRaw<
        { id: string; type: string; payload: Record<string, unknown>; attempts: number; max_attempts: number }[]
      >`
        UPDATE jobs
           SET status = 'RUNNING', locked_at = ${now}, locked_by = ${workerId},
               attempts = attempts + 1, updated_at = ${now}
         WHERE id IN (
           SELECT id FROM jobs
            WHERE (status IN ('PENDING', 'FAILED') AND run_at <= ${now})
               OR (status = 'RUNNING' AND locked_at < ${staleBefore})
            ORDER BY run_at
            LIMIT ${limit}
            FOR UPDATE SKIP LOCKED
         )
        RETURNING id, type, payload, attempts, max_attempts`;
      return rows.map((r) => ({
        id: r.id,
        type: r.type,
        payload: r.payload,
        attempts: r.attempts,
        maxAttempts: r.max_attempts,
      }));
    },

    async complete(id, at) {
      await client.job.update({
        where: { id },
        data: { status: "SUCCEEDED", completedAt: at, lockedAt: null, lockedBy: null, lastError: null },
      });
    },

    async fail(id, error, retryAt) {
      await client.job.update({
        where: { id },
        data: {
          status: retryAt ? "FAILED" : "DEAD",
          lastError: error.slice(0, 500),
          lockedAt: null,
          lockedBy: null,
          ...(retryAt ? { runAt: retryAt } : {}),
        },
      });
    },

    async countDead() {
      return client.job.count({ where: { status: "DEAD" } });
    },
    async listRecent(take) {
      const rows = await client.job.findMany({
        orderBy: { createdAt: "desc" },
        take,
        select: {
          id: true,
          type: true,
          payload: true,
          attempts: true,
          maxAttempts: true,
          status: true,
          runAt: true,
          lastError: true,
          completedAt: true,
          createdAt: true,
        },
      });
      return rows.map((r) => ({ ...r, payload: r.payload as Record<string, unknown> }));
    },
  };
}
