import { ILLUSTRATIVE_MAKEHAM } from "@/domain/annuity/mortality";
import { incomeAtPayoutStart } from "@/domain/annuity/outlook";
import { addDays, startOfDayInLagos, todayInLagos, type IsoDate } from "@/domain/calendar";
import { formatNaira } from "@/domain/money";
import { payoutKey, payoutsDue } from "@/domain/payouts/schedule";
import { isLive } from "@/domain/policy/status";
import { assertPermission, type CurrentUser } from "../auth/guards";
import { AppError, notFound } from "../errors";
import type { PayoutGateway, PayoutResult } from "../payments/payout-gateway";
import type { Repositories, UnitOfWork } from "../repositories";
import type { PayoutRecord, PayoutScheduleRecord } from "../repositories/payout-repository";
import { abandon, formatDay, orElse, ownerUserId, policiesByStatus } from "./batch";
import { settledAfterTermination } from "./late-settlement";
import { STALE_PROCESSING_MS } from "./purchase-service";

export type StartOutcome = "started" | "waiting" | "skipped";
export type PayOutcome = "paid" | "failed" | "skipped";

/**
 * Pays customers their income. Several independent guards stop a month being paid twice:
 *
 * 1. One row per policy and month (two unique constraints in the database).
 * 2. One job per payout attempt (the queue's dedupe key).
 * 3. Only one worker can move a payout from PENDING to PROCESSING (compare-and-set).
 * 4. The provider treats a repeated idempotency key as the same transfer, which covers the
 *    one case the database cannot: money sent, but the answer lost.
 */
export interface PayoutService {
  /** Queues a job for every policy whose payout start date has arrived. */
  enqueueStarts(): Promise<number>;
  /** Job handler: fixes the income for life and moves the policy to Payout Active. */
  start(policyId: string): Promise<StartOutcome>;
  /** Creates the payout rows owed up to today, including months missed or held. Idempotent. */
  scheduleDue(): Promise<number>;
  /** Queues a payment job for everything payable. Idempotent through dedupe keys. */
  enqueuePayments(): Promise<number>;
  /** Job handler: makes one payment. */
  pay(payoutId: string): Promise<PayOutcome>;
  changeAccount(actor: CurrentUser | null, policyId: string, payoutAccountToken: string): Promise<void>;
}

const formatMonth = (iso: IsoDate) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-NG", { month: "long", year: "numeric", timeZone: "UTC" });

export function createPayoutService(deps: {
  uow: UnitOfWork;
  clock: () => Date;
  gateway: PayoutGateway;
}): PayoutService {
  const schedule = (repos: Repositories, income: PayoutScheduleRecord, today: IsoDate) =>
    repos.payouts.scheduleMany(
      payoutsDue(income, today).map((due) => ({
        policyId: income.policyId,
        ...due,
        idempotencyKey: payoutKey(income.policyId, due.periodStart),
      })),
    );

  const enqueuePayment = (repos: Repositories, p: PayoutRecord) =>
    repos.jobs.enqueue({
      type: "payout.pay",
      payload: { payoutId: p.id },
      dedupeKey:
        p.status === "PROCESSING"
          ? `payout:${p.id}:resume:${p.attemptCount}:${p.updatedAt.getTime()}`
          : `payout:${p.id}:${p.attemptCount + 1}`,
    });

  return {
    async enqueueStarts() {
      const today = todayInLagos(deps.clock());
      let queued = 0;
      for await (const policy of policiesByStatus(deps.uow, "ACTIVE_ACCUMULATING", { payoutStartsBy: today })) {
        // One job per policy rather than a loop here: if one policy has a problem, the others still start.
        const isNew = await deps.uow((r) =>
          r.jobs.enqueue({
            type: "payout.start",
            payload: { policyId: policy.id },
            dedupeKey: `payout-start:${policy.id}:${today}`,
          }),
        );
        if (isNew) queued++;
      }
      return queued;
    },

    async start(policyId) {
      const now = deps.clock();
      const today = todayInLagos(now);

      return orElse(deps.uow, "waiting" as const, async (repos): Promise<StartOutcome> => {
        const policy = await repos.policies.findById(policyId);
        if (!policy || policy.status !== "ACTIVE_ACCUMULATING" || policy.payoutStartDate > today) return "skipped";
        const customer = await repos.customers.findById(policy.customerId);
        if (!customer || !policy.activatedAt) throw new Error(`policy ${policyId} is incomplete`);

        const started = await repos.policies.changeStatus({
          id: policy.id,
          expectedVersion: policy.version,
          from: "ACTIVE_ACCUMULATING",
          to: "PAYOUT_ACTIVE",
          reason: "Payout start date reached",
          actorId: null,
          payoutStartedAt: now,
        });
        if (!started) return "skipped";

        // Close the contributions first, then read them: anything a collector claimed in the
        // meantime now shows as PROCESSING. The fund is not final until that is settled.
        const cancelled = await repos.contributions.cancelOpen(policy.id, "Income has started");
        const contributions = await repos.contributions.listByPolicy(policy.id);
        if (contributions.some((c) => c.status === "PROCESSING")) {
          return abandon("a contribution is still being confirmed");
        }

        const { fundMinor, monthlyIncomeMinor } = incomeAtPayoutStart(
          {
            activatedOn: todayInLagos(policy.activatedAt),
            lumpSumMinor: policy.lumpSumMinor,
            monthlyContributionMinor: policy.monthlyContributionMinor,
            contributionDay: policy.contributionDay,
            guaranteedRateBps: policy.guaranteedRateBps,
            incomeEscalationBps: policy.incomeEscalationBps,
            payoutStartDate: policy.payoutStartDate,
            dateOfBirth: customer.dateOfBirth,
          },
          contributions
            .filter((c) => c.status === "PAID" && c.paidAt)
            .map((c) => ({ paidOn: todayInLagos(c.paidAt!), amountMinor: c.amountMinor })),
          ILLUSTRATIVE_MAKEHAM,
        );
        const income: PayoutScheduleRecord = {
          policyId: policy.id,
          fundAtPayoutStartMinor: fundMinor,
          monthlyAmountMinor: monthlyIncomeMinor,
          incomeEscalationBps: policy.incomeEscalationBps,
          firstPaymentDate: policy.payoutStartDate,
          mortalityTable: ILLUSTRATIVE_MAKEHAM.name,
        };
        await repos.payouts.createSchedule(income);
        await repos.audit.append({
          actorId: null,
          actorRole: null,
          action: "policy.payout_started",
          entityType: "policy",
          entityId: policy.id,
          metadata: {
            from: "ACTIVE_ACCUMULATING",
            to: "PAYOUT_ACTIVE",
            fundAtPayoutStartMinor: fundMinor,
            monthlyAmountMinor: monthlyIncomeMinor,
            contributionsCancelled: cancelled,
          },
        });
        await repos.notifications.create({
          userId: customer.userId,
          type: "payout.started",
          title: "Your income has started",
          body: `Policy ${policy.policyNumber} now pays you ${formatNaira(monthlyIncomeMinor)} a month for life.${
            policy.payoutAccountToken ? "" : " Please add a bank account on your policy page so we can pay you."
          }`,
        });

        // Queue the first payment here, so it goes out in this run instead of tomorrow's.
        await schedule(repos, income, today);
        for (const payout of await repos.payouts.listByPolicy(policy.id)) await enqueuePayment(repos, payout);
        return "started";
      });
    },

    async scheduleDue() {
      const today = todayInLagos(deps.clock());
      let created = 0;
      // Suspended policies are not visited, so their months are held, then caught up once resumed.
      for await (const policy of policiesByStatus(deps.uow, "PAYOUT_ACTIVE")) {
        created += await deps.uow(async (repos) => {
          const income = await repos.payouts.findSchedule(policy.id);
          return income ? schedule(repos, income, today) : 0;
        });
      }
      return created;
    },

    async enqueuePayments() {
      const now = deps.clock();
      const staleBefore = new Date(now.getTime() - STALE_PROCESSING_MS);
      return deps.uow(async (repos) => {
        let queued = 0;
        for (const payout of await repos.payouts.listPayable({ now, staleBefore, take: 1000 })) {
          if (await enqueuePayment(repos, payout)) queued++;
        }
        return queued;
      });
    },

    async pay(payoutId) {
      const now = deps.clock();
      const staleBefore = new Date(now.getTime() - STALE_PROCESSING_MS);

      // 1. Claim it, in a short transaction.
      const claim = await deps.uow(async (repos) => {
        const payout = await repos.payouts.findById(payoutId);
        const policy = payout && (await repos.policies.findById(payout.policyId));
        if (!payout || !policy) return null;
        let attempt: number;
        if (payout.status === "PROCESSING") {
          // An earlier attempt never finished. Repeat it under the same key: the provider replays, never re-pays.
          if (!(await repos.payouts.reclaimStale(payout.id, staleBefore))) return null;
          attempt = payout.attemptCount;
        } else {
          if (payout.nextAttemptAt && payout.nextAttemptAt > now) return null;
          if (!(await repos.payouts.claim(payout.id))) return null; // paid, held, or someone else has it
          attempt = payout.attemptCount + 1;
        }
        return { payout, policy, attempt, userId: await ownerUserId(repos, policy) };
      });
      if (!claim) return "skipped";

      // 2. Pay, outside any transaction.
      const { payout, policy, attempt, userId } = claim;
      const idempotencyKey = `${payout.idempotencyKey}:attempt-${attempt}`;
      const audit = (repos: Repositories, action: string, metadata: Record<string, unknown> = {}) =>
        repos.audit.append({
          actorId: null,
          actorRole: null,
          action,
          entityType: "payout",
          entityId: payout.id,
          metadata: {
            policyId: policy.id,
            periodStart: payout.periodStart,
            amountMinor: payout.amountMinor,
            idempotencyKey,
            ...metadata,
          },
        });

      let result: PayoutResult;
      if (!policy.payoutAccountToken) {
        result = { status: "failed", reason: "No bank account on file" };
      } else {
        try {
          result = await deps.gateway.send({
            idempotencyKey,
            amountMinor: payout.amountMinor,
            currency: "NGN",
            payoutAccountToken: policy.payoutAccountToken,
            description: `Income for ${payout.periodStart.slice(0, 7)}, policy ${policy.policyNumber}`,
          });
        } catch (error) {
          // The money may have moved. It stays PROCESSING, and is resumed later under the same key.
          await deps.uow((repos) => audit(repos, "payout.outcome_unknown"));
          throw error;
        }
      }

      // 3. Record what happened.
      return deps.uow(async (repos): Promise<PayOutcome> => {
        const at = deps.clock();
        const amount = formatNaira(payout.amountMinor);
        const month = formatMonth(payout.periodStart);
        const policyEnded = await settledAfterTermination(repos, policy.id, {
          kind: "payout",
          paymentIds: [payout.id],
          amountMinor: payout.amountMinor,
          outcome: result.status === "succeeded" ? "paid" : "failed",
          periodStart: payout.periodStart,
        });
        if (result.status === "succeeded") {
          await repos.payouts.markPaid(payout.id, { providerReference: result.providerReference, paidAt: at });
          await audit(repos, "payout.paid", { providerReference: result.providerReference });
          if (policyEnded) return "paid";
          await repos.notifications.create({
            userId,
            type: "payout.paid",
            title: "Your income has been paid",
            body: `We sent ${amount} to your bank account for ${month} (policy ${policy.policyNumber}).`,
          });
          return "paid";
        }

        // Money owed is never given up on: it is tried again every day until it succeeds.
        const nextAttemptAt = startOfDayInLagos(addDays(todayInLagos(at), 1));
        await repos.payouts.markFailed(payout.id, result.reason, nextAttemptAt);
        await audit(repos, "payout.failed", { reason: result.reason });
        if (policyEnded) {
          await repos.payouts.cancelOpen(policy.id, result.reason);
          return "failed";
        }
        if (payout.failureReason !== result.reason) {
          await repos.notifications.create({
            userId,
            type: "payout.failed",
            title: "We could not pay your income",
            body: policy.payoutAccountToken
              ? `Your ${amount} for ${month} could not be paid (${result.reason}). It is still yours: we will try again every day. Please check the bank account on your policy page.`
              : `Your ${amount} for ${month} is ready. Please add a bank account on your policy page so we can pay it.`,
          });
        }
        return "failed";
      });
    },

    async changeAccount(actorInput, policyId, payoutAccountToken) {
      const actor = assertPermission(actorInput, "payout-account:manage:own");
      await deps.uow(async (repos) => {
        const policy = await repos.policies.findById(policyId);
        if (!policy || actor.customerId === null || policy.customerId !== actor.customerId) throw notFound("Policy");
        if (!isLive(policy.status)) throw new AppError("INVALID_STATE", "This policy does not pay an income.");
        await repos.policies.setPayoutAccount(policy.id, payoutAccountToken);
        await repos.payouts.retrySoon(policy.id);
        await repos.audit.append({
          actorId: actor.id,
          actorRole: actor.role,
          action: "policy.payout_account_changed",
          entityType: "policy",
          entityId: policy.id,
        });
        // Redirecting someone's income is what an account thief would do, so the owner always hears about it.
        await repos.notifications.create({
          userId: actor.id,
          type: "payout.account_changed",
          title: "Your bank account was changed",
          body: `Income from policy ${policy.policyNumber} will be paid into the new account from ${formatDay(todayInLagos(deps.clock()))}. If this was not you, contact us straight away.`,
        });
      });
    },
  };
}
