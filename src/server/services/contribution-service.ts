import { addDays, todayInLagos, utcToIsoDate } from "@/domain/calendar";
import { afterFailedAttempt } from "@/domain/contributions/retry";
import { monthlyDueDates, schedulingHorizon } from "@/domain/contributions/schedule";
import { formatNaira } from "@/domain/money";
import { isLive } from "@/domain/policy/status";
import { assertPermission, type CurrentUser } from "../auth/guards";
import { AppError, notFound } from "../errors";
import type { ChargeResult, PaymentGateway } from "../payments/payment-gateway";
import type { UnitOfWork } from "../repositories";
import type { ContributionRecord } from "../repositories/contribution-repository";
import type { PolicyRecord } from "../repositories/policy-repository";
import { formatDay, ownerUserId, policiesByStatus } from "./batch";
import { settledAfterTermination } from "./late-settlement";
import { STALE_PROCESSING_MS } from "./purchase-service";

export type CollectOutcome = "paid" | "failed" | "missed" | "skipped" | "cancelled";

export interface ContributionService {
  /** Creates the monthly contribution rows falling due over the next few days. Idempotent. */
  scheduleUpcoming(): Promise<number>;
  /** "Payment due soon" notifications, once per contribution. */
  sendReminders(): Promise<number>;
  /** Queues collection (and reconciliation) jobs for everything due. Idempotent through dedupe keys. */
  enqueueCollections(): Promise<number>;
  /** Job handler: collects one contribution if it is due. */
  collect(contributionId: string): Promise<CollectOutcome>;
  /** The customer pays a failed or overdue contribution now instead of waiting for the retry. */
  payNow(actor: CurrentUser | null, contributionId: string): Promise<CollectOutcome>;
  changePaymentMethod(actor: CurrentUser | null, policyId: string, paymentMethodToken: string): Promise<void>;
}

export interface ContributionDeps {
  uow: UnitOfWork;
  clock: () => Date;
  payments: PaymentGateway;
}

export function createContributionService(deps: ContributionDeps): ContributionService {
  /** Claim, charge outside any transaction, record. Shared by the scheduled job and "pay now". */
  async function collectOne(contributionId: string, actor: CurrentUser | null): Promise<CollectOutcome> {
    const now = deps.clock();
    const today = todayInLagos(now);
    const staleBefore = new Date(now.getTime() - STALE_PROCESSING_MS);

    const claim = await deps.uow(async (repos) => {
      const c = await repos.contributions.findById(contributionId);
      const policy = c && (await repos.policies.findById(c.policyId));
      if (actor && (!c || !policy || actor.customerId === null || policy.customerId !== actor.customerId)) {
        throw notFound("Contribution");
      }
      if (!c || !policy) return { outcome: "skipped" } as const;

      // An unanswered charge is followed up even after the policy has ended: the money may have been taken.
      const unanswered = c.status === "PROCESSING" && policy.activatedAt !== null;
      if (policy.status !== "ACTIVE_ACCUMULATING" && !unanswered) {
        // First payments belong to the checkout; anything else can no longer be collected.
        if (policy.status === "PENDING_PAYMENT" || policy.status === "QUOTED") return { outcome: "skipped" } as const;
        const cancelled = await repos.contributions.cancelOpen(policy.id, "Policy is no longer accumulating");
        if (cancelled > 0) {
          await repos.audit.append({
            actorId: null,
            actorRole: null,
            action: "contribution.cancelled",
            entityType: "policy",
            entityId: policy.id,
            metadata: { count: cancelled, policyStatus: policy.status },
          });
        }
        return { outcome: "cancelled" } as const;
      }

      let attempt: number;
      if (c.status === "SCHEDULED" || c.status === "FAILED") {
        const notYetDue =
          c.status === "SCHEDULED" ? c.dueDate > today : c.nextAttemptAt !== null && c.nextAttemptAt > now;
        if (!actor && notYetDue) return { outcome: "skipped" } as const;
        if (actor && c.status === "SCHEDULED" && c.dueDate > today) {
          throw new AppError("INVALID_STATE", "This contribution is not due yet.");
        }
        if ((await repos.contributions.claim([c.id])) !== 1) return { outcome: "skipped" } as const;
        attempt = c.attemptCount + 1;
      } else if (c.status === "PROCESSING") {
        // An earlier attempt never finished. Repeat it with the same key so the provider replays, not re-charges.
        if (!(await repos.contributions.reclaimStale(c.id, staleBefore))) {
          if (actor) throw new AppError("CONFLICT", "This payment is already being processed.");
          return { outcome: "skipped" } as const;
        }
        attempt = c.attemptCount;
      } else {
        if (actor) throw new AppError("INVALID_STATE", "This contribution has nothing left to pay.");
        return { outcome: "skipped" } as const;
      }

      return { outcome: "claimed", c, policy, attempt, userId: await ownerUserId(repos, policy) } as const;
    });
    if (claim.outcome !== "claimed") return claim.outcome;

    const { c, policy, attempt, userId } = claim;
    const idempotencyKey = `${c.idempotencyKey}:attempt-${attempt}`;
    const actorId = actor?.id ?? null;
    const actorRole = actor?.role ?? null;

    let result: ChargeResult;
    if (!policy.paymentMethodToken) {
      result = { status: "declined", reason: "No payment method on file" };
    } else {
      try {
        result = await deps.payments.charge({
          idempotencyKey,
          amountMinor: c.amountMinor,
          currency: "NGN",
          paymentMethodToken: policy.paymentMethodToken,
          description: `Contribution for policy ${policy.policyNumber}, due ${c.dueDate}`,
        });
      } catch (error) {
        // Unknown outcome: stays PROCESSING; the stale sweep repeats this exact request later.
        await deps.uow((repos) =>
          repos.audit.append({
            actorId,
            actorRole,
            action: "contribution.outcome_unknown",
            entityType: "contribution",
            entityId: c.id,
            metadata: { policyId: policy.id, idempotencyKey },
          }),
        );
        if (actor) {
          throw new AppError(
            "UNAVAILABLE",
            "We could not confirm this payment. Please do not pay again: we will check it shortly.",
          );
        }
        throw error;
      }
    }

    const outcome = await deps.uow(async (repos): Promise<CollectOutcome> => {
      const at = deps.clock();
      const policyEnded = await settledAfterTermination(repos, policy.id, {
        kind: "contribution",
        paymentIds: [c.id],
        amountMinor: c.amountMinor,
        outcome: result.status === "succeeded" ? "paid" : "failed",
      });
      if (result.status === "succeeded") {
        await repos.contributions.markPaid([c.id], { providerReference: result.providerReference, paidAt: at });
        await repos.audit.append({
          actorId,
          actorRole,
          action: "contribution.paid",
          entityType: "contribution",
          entityId: c.id,
          metadata: { policyId: policy.id, amountMinor: c.amountMinor, dueDate: c.dueDate, attempt, idempotencyKey },
        });
        if (policyEnded) return "paid";
        await repos.notifications.create({
          userId,
          type: "contribution.paid",
          title: "Contribution received",
          body: `We collected your contribution of ${formatNaira(c.amountMinor)} for policy ${policy.policyNumber}.`,
        });
        return "paid";
      }

      if (policyEnded) {
        await repos.contributions.markFailed([c.id], result.reason);
        await repos.contributions.cancelOpen(policy.id, result.reason);
        await repos.audit.append({
          actorId,
          actorRole,
          action: "contribution.failed",
          entityType: "contribution",
          entityId: c.id,
          metadata: { policyId: policy.id, attempt, reason: result.reason, idempotencyKey },
        });
        return "cancelled";
      }
      const next = afterFailedAttempt(attempt, at);
      if (next.status === "FAILED") {
        await repos.contributions.markFailed([c.id], result.reason, next.nextAttemptAt);
        await repos.notifications.create({
          userId,
          type: "contribution.failed",
          title: "We could not collect your contribution",
          body: `Your contribution of ${formatNaira(c.amountMinor)} for policy ${policy.policyNumber} was declined (${result.reason}). We will try again on ${formatDay(todayInLagos(next.nextAttemptAt))}, or you can pay it now from your policy page.`,
        });
      } else {
        await repos.contributions.markMissed([c.id], result.reason);
        await repos.notifications.create({
          userId,
          type: "contribution.missed",
          title: "Contribution missed",
          body: `We could not collect your contribution of ${formatNaira(c.amountMinor)} due ${formatDay(c.dueDate)} for policy ${policy.policyNumber}. Your policy stays active, but your projected income is now lower.`,
        });
      }
      await repos.audit.append({
        actorId,
        actorRole,
        action: next.status === "FAILED" ? "contribution.failed" : "contribution.missed",
        entityType: "contribution",
        entityId: c.id,
        metadata: { policyId: policy.id, attempt, reason: result.reason, idempotencyKey },
      });
      return next.status === "FAILED" ? "failed" : "missed";
    });
    // Thrown after the transaction, so the recorded failure is kept.
    if (actor && outcome !== "paid" && result.status === "declined") {
      throw new AppError("PAYMENT_FAILED", `Your payment was declined (${result.reason}).`);
    }
    return outcome;
  }

  return {
    async scheduleUpcoming() {
      const today = todayInLagos(deps.clock());
      let created = 0;
      for await (const policy of policiesByStatus(deps.uow, "ACTIVE_ACCUMULATING")) {
        if (policy.monthlyContributionMinor === 0 || !policy.activatedAt) continue;
        created += await deps.uow(async (repos) => {
          const activatedOn = todayInLagos(policy.activatedAt!);
          const latest = await repos.contributions.latestDueDate(policy.id);
          const dates = monthlyDueDates(
            { activatedOn, contributionDay: policy.contributionDay, payoutStartDate: policy.payoutStartDate },
            { after: latest ?? activatedOn, until: schedulingHorizon(today) },
          );
          return repos.contributions.scheduleMany(
            dates.map((dueDate) => ({
              policyId: policy.id,
              type: "MONTHLY" as const,
              amountMinor: policy.monthlyContributionMinor,
              dueDate,
              idempotencyKey: `contribution:${policy.id}:${dueDate.slice(0, 7)}`,
            })),
          );
        });
      }
      return created;
    },

    async sendReminders() {
      const now = deps.clock();
      const today = todayInLagos(now);
      const due = await deps.uow((r) =>
        r.contributions.listNeedingReminder(addDays(today, 1), schedulingHorizon(today)),
      );
      let sent = 0;
      for (const c of due) {
        sent += await deps.uow(async (repos) => {
          const policy = await repos.policies.findById(c.policyId);
          if (!policy || policy.status !== "ACTIVE_ACCUMULATING") return 0;
          await repos.notifications.create({
            userId: await ownerUserId(repos, policy),
            type: "contribution.reminder",
            title: "Contribution due soon",
            body: `Your contribution of ${formatNaira(c.amountMinor)} for policy ${policy.policyNumber} will be collected on ${formatDay(c.dueDate)}.`,
          });
          await repos.contributions.markReminded(c.id, now);
          return 1;
        });
      }
      return sent;
    },

    async enqueueCollections() {
      const now = deps.clock();
      const today = todayInLagos(now);
      const staleBefore = new Date(now.getTime() - STALE_PROCESSING_MS);
      return deps.uow(async (repos) => {
        const work = await repos.contributions.listCollectable({ today, now, staleBefore, take: 1000 });
        const policies = new Map<string, PolicyRecord | null>();
        let queued = 0;
        for (const c of work) {
          // Includes when it got stuck, so a resume that ran too early does not use up the only one.
          const stuckSince = c.updatedAt.getTime();
          if (!policies.has(c.policyId)) policies.set(c.policyId, await repos.policies.findById(c.policyId));
          const policy = policies.get(c.policyId);
          if (!policy) continue;
          const awaitingFirstPayment = policy.activatedAt === null;
          let job: { type: string; payload: Record<string, unknown>; dedupeKey: string };
          if (c.status === "PROCESSING" && awaitingFirstPayment) {
            // A first payment whose outcome is unknown.
            job = {
              type: "payment.reconcile_initial",
              payload: { policyId: policy.id },
              dedupeKey: `reconcile-initial:${policy.id}:${c.attemptCount}:${stuckSince}`,
            };
          } else if (c.status === "PROCESSING") {
            job = {
              type: "contribution.collect",
              payload: { contributionId: c.id },
              dedupeKey: `collect:${c.id}:resume:${c.attemptCount}:${stuckSince}`,
            };
          } else if (awaitingFirstPayment) {
            continue; // first payments are only ever taken at the checkout, with the customer present
          } else {
            // Collects it, or cancels it if the policy is no longer accumulating.
            job = {
              type: "contribution.collect",
              payload: { contributionId: c.id },
              dedupeKey: `collect:${c.id}:${c.attemptCount + 1}`,
            };
          }
          if (await repos.jobs.enqueue(job)) queued++;
        }
        return queued;
      });
    },

    collect(contributionId) {
      return collectOne(contributionId, null);
    },

    async payNow(actorInput, contributionId) {
      const actor = assertPermission(actorInput, "contribution:manage:own");
      return collectOne(contributionId, actor);
    },

    async changePaymentMethod(actorInput, policyId, paymentMethodToken) {
      const actor = assertPermission(actorInput, "contribution:manage:own");
      await deps.uow(async (repos) => {
        const policy = await repos.policies.findById(policyId);
        if (!policy || actor.customerId === null || policy.customerId !== actor.customerId) throw notFound("Policy");
        if (!isLive(policy.status)) throw new AppError("INVALID_STATE", "This policy has no payments to make.");
        await repos.policies.setPaymentMethod(policy.id, paymentMethodToken);
        // The token is not logged: only that it changed, and when.
        await repos.audit.append({
          actorId: actor.id,
          actorRole: actor.role,
          action: "policy.payment_method_changed",
          entityType: "policy",
          entityId: policy.id,
          metadata: { changedOn: utcToIsoDate(deps.clock()) },
        });
      });
    },
  };
}

export type { ContributionRecord };
