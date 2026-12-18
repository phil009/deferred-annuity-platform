import { z } from "zod";
import { assertPermission, type CurrentUser } from "../auth/guards";
import type { UnitOfWork } from "../repositories";
import type { JobSummary } from "../repositories/job-repository";
import type { ContributionService } from "../services/contribution-service";
import type { PurchaseService } from "../services/purchase-service";
import { createJobWorker, type DrainResult, type JobHandler } from "./job-worker";

export interface DailyRunSummary {
  contributionsScheduled: number;
  remindersSent: number;
  jobsQueued: number;
  jobs: DrainResult;
}

export interface DailyRunService {
  /** Called by Vercel Cron (system) or by an admin with `jobs:run`. Safe to run any number of times. */
  run(trigger: { actor: CurrentUser | null; workerId: string; maxJobs?: number }): Promise<DailyRunSummary>;
  /** The latest jobs, for the admin page. Needs `jobs:run`. */
  recentJobs(actor: CurrentUser | null): Promise<JobSummary[]>;
}

const contributionPayload = z.object({ contributionId: z.uuid() });
const policyPayload = z.object({ policyId: z.uuid() });

export function createDailyRun(deps: {
  uow: UnitOfWork;
  clock: () => Date;
  contributions: ContributionService;
  purchase: PurchaseService;
}): DailyRunService {
  // Payloads are parsed before use: a malformed job fails loudly instead of acting on bad data.
  const handlers: Record<string, JobHandler> = {
    "contribution.collect": (payload) => deps.contributions.collect(contributionPayload.parse(payload).contributionId),
    "payment.reconcile_initial": (payload) =>
      deps.purchase.reconcileInitialPayment(policyPayload.parse(payload).policyId),
  };
  const worker = createJobWorker({ uow: deps.uow, clock: deps.clock, handlers });

  return {
    async run({ actor, workerId, maxJobs = 200 }) {
      // A person may trigger a run only with `jobs:run`. The cron route passes no actor after checking its secret.
      if (actor) assertPermission(actor, "jobs:run");

      const contributionsScheduled = await deps.contributions.scheduleUpcoming();
      const remindersSent = await deps.contributions.sendReminders();
      const jobsQueued = await deps.contributions.enqueueCollections();
      const jobs = await worker.drain({ workerId, maxJobs });
      const summary = { contributionsScheduled, remindersSent, jobsQueued, jobs };

      await deps.uow((r) =>
        r.audit.append({
          actorId: actor?.id ?? null,
          actorRole: actor?.role ?? null,
          action: actor ? "jobs.daily_run_manual" : "jobs.daily_run",
          entityType: "system",
          entityId: "daily-run",
          metadata: { ...summary, workerId },
        }),
      );
      return summary;
    },

    async recentJobs(actorInput) {
      assertPermission(actorInput, "jobs:run");
      return deps.uow((r) => r.jobs.listRecent(20));
    },
  };
}
