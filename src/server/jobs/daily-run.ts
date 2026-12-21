import { z } from "zod";
import { assertPermission, type CurrentUser } from "../auth/guards";
import type { UnitOfWork } from "../repositories";
import type { JobSummary } from "../repositories/job-repository";
import type { EventDelivery } from "../integrations/claims/event-delivery";
import type { ContributionService } from "../services/contribution-service";
import type { PayoutService } from "../services/payout-service";
import type { ProofOfLifeService } from "../services/proof-of-life-service";
import type { PurchaseService } from "../services/purchase-service";
import { createJobWorker, type DrainResult, type JobHandler } from "./job-worker";

export interface DailyRunSummary {
  contributionsScheduled: number;
  /** Contribution and proof-of-life reminders. */
  remindersSent: number;
  policiesSuspended: number;
  payoutsScheduled: number;
  checksOpened: number;
  jobsQueued: number;
  jobs: DrainResult;
  /** Sent to the Claims System on this run. */
  eventsDelivered: number;
}

export interface DailyRunService {
  /** Called by Vercel Cron (system) or by an admin with `jobs:run`. Safe to run any number of times. */
  run(trigger: { actor: CurrentUser | null; workerId: string; maxJobs?: number }): Promise<DailyRunSummary>;
  /** The latest jobs, for the admin page. Needs `jobs:run`. */
  recentJobs(actor: CurrentUser | null): Promise<JobSummary[]>;
}

const contributionPayload = z.object({ contributionId: z.uuid() });
const policyPayload = z.object({ policyId: z.uuid() });
const payoutPayload = z.object({ payoutId: z.uuid() });

export function createDailyRun(deps: {
  uow: UnitOfWork;
  clock: () => Date;
  contributions: ContributionService;
  purchase: PurchaseService;
  payouts: PayoutService;
  proofOfLife: ProofOfLifeService;
  /** Optional, so tests about the other steps need not set it up. */
  events?: EventDelivery;
}): DailyRunService {
  // Payloads are parsed before use: a malformed job fails loudly instead of acting on bad data.
  const handlers: Record<string, JobHandler> = {
    "contribution.collect": (payload) => deps.contributions.collect(contributionPayload.parse(payload).contributionId),
    "payment.reconcile_initial": (payload) =>
      deps.purchase.reconcileInitialPayment(policyPayload.parse(payload).policyId),
    "payout.start": (payload) => deps.payouts.start(policyPayload.parse(payload).policyId),
    "payout.pay": (payload) => deps.payouts.pay(payoutPayload.parse(payload).payoutId),
  };
  const worker = createJobWorker({ uow: deps.uow, clock: deps.clock, handlers });

  return {
    async run({ actor, workerId, maxJobs = 200 }) {
      // A person may trigger a run only with `jobs:run`. The cron route passes no actor after checking its secret.
      if (actor) assertPermission(actor, "jobs:run");

      // Suspend first, so nobody whose grace period ended yesterday is paid today.
      const policiesSuspended = await deps.proofOfLife.suspendOverdue();
      const startsQueued = await deps.payouts.enqueueStarts();
      const payoutsScheduled = await deps.payouts.scheduleDue();
      const payoutsQueued = await deps.payouts.enqueuePayments();

      const contributionsScheduled = await deps.contributions.scheduleUpcoming();
      const collectionsQueued = await deps.contributions.enqueueCollections();
      const checksOpened = await deps.proofOfLife.openDueChecks();
      const remindersSent = (await deps.contributions.sendReminders()) + (await deps.proofOfLife.sendReminders());

      const jobs = await worker.drain({ workerId, maxJobs });
      // Last, so events the jobs above raised (a payment settling after a death) go out today.
      const delivery = await deps.events?.deliver();
      const summary: DailyRunSummary = {
        contributionsScheduled,
        remindersSent,
        policiesSuspended,
        payoutsScheduled,
        checksOpened,
        jobsQueued: startsQueued + payoutsQueued + collectionsQueued,
        jobs,
        eventsDelivered: delivery?.delivered ?? 0,
      };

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
