import type { UnitOfWork } from "../repositories";

export type JobHandler = (payload: Record<string, unknown>) => Promise<unknown>;

export interface DrainResult {
  succeeded: number;
  retrying: number;
  dead: number;
}

/** A job that has been RUNNING this long belongs to a worker that died; another worker may take it. */
export const STALE_JOB_MS = 10 * 60 * 1000;

/** Exponential backoff: 2, 4, 8… minutes, capped at an hour. */
export function retryDelayMs(attempts: number): number {
  return Math.min(2 ** attempts, 60) * 60 * 1000;
}

/**
 * Drains the jobs table. Each batch is claimed in its own short transaction (FOR UPDATE
 * SKIP LOCKED), then every job runs outside it, so parallel cron invocations share the work
 * and a slow job never holds locks. A failing job is retried with backoff until its
 * max attempts, then marked DEAD for an operator to look at.
 */
export function createJobWorker(deps: { uow: UnitOfWork; clock: () => Date; handlers: Record<string, JobHandler> }) {
  return {
    async drain(options: { workerId: string; maxJobs: number; batchSize?: number }): Promise<DrainResult> {
      const result: DrainResult = { succeeded: 0, retrying: 0, dead: 0 };
      let processed = 0;

      while (processed < options.maxJobs) {
        const now = deps.clock();
        const batch = await deps.uow((r) =>
          r.jobs.claimBatch({
            workerId: options.workerId,
            now,
            limit: Math.min(options.batchSize ?? 10, options.maxJobs - processed),
            staleBefore: new Date(now.getTime() - STALE_JOB_MS),
          }),
        );
        if (batch.length === 0) break;

        for (const job of batch) {
          processed++;
          const handler = deps.handlers[job.type];
          try {
            if (!handler) throw new Error(`No handler for job type "${job.type}"`);
            await handler(job.payload);
            await deps.uow((r) => r.jobs.complete(job.id, deps.clock()));
            result.succeeded++;
          } catch (error) {
            // Only the error's name and message are stored: never payloads or stack traces with data in them.
            const message = error instanceof Error ? `${error.name}: ${error.message}` : "Unknown error";
            const retry = handler !== undefined && job.attempts < job.maxAttempts;
            const retryAt = retry ? new Date(deps.clock().getTime() + retryDelayMs(job.attempts)) : null;
            await deps.uow((r) => r.jobs.fail(job.id, message, retryAt));
            if (retry) result.retrying++;
            else result.dead++;
          }
        }
      }
      return result;
    },
  };
}
