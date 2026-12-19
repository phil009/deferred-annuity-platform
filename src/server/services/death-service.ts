import { ILLUSTRATIVE_MAKEHAM } from "@/domain/annuity/mortality";
import { incomeAtPayoutStart } from "@/domain/annuity/outlook";
import { isValidIsoDate, todayInLagos, type IsoDate } from "@/domain/calendar";
import { settlementAtDeath } from "@/domain/policy/settlement";
import { assertPermission, type CurrentUser } from "../auth/guards";
import { AppError, forbidden, notFound, validationError } from "../errors";
import type { Repositories, UnitOfWork } from "../repositories";
import type { CustomerRecord } from "../repositories/customer-repository";
import type { PolicyRecord } from "../repositories/policy-repository";

export interface DeathReport {
  dateOfDeath: IsoDate;
  /** Typed in by the officer: ending a policy cannot be undone. */
  confirmPolicyNumber: string;
}

export interface DeathReportResult {
  policiesEnded: number;
  claimsRaised: number;
}

export interface DeathService {
  /**
   * Ends every open policy of the person who held this one, stops all payments in both
   * directions, and raises a claim for each policy that money was paid into.
   */
  report(actor: CurrentUser | null, policyId: string, report: DeathReport): Promise<DeathReportResult>;
}

const ENDED = "Policy ended: death reported";

export const normalizePolicyNumber = (text: string) => text.trim().toUpperCase();

export function createDeathService(deps: { uow: UnitOfWork; clock: () => Date }): DeathService {
  return {
    async report(actorInput, policyId, { dateOfDeath, confirmPolicyNumber }) {
      const actor = assertPermission(actorInput, "death:report");
      const now = deps.clock();
      const invalidDate = (message: string) => validationError("Please check the date.", { dateOfDeath: [message] });
      if (!isValidIsoDate(dateOfDeath)) throw invalidDate("Enter the date of death.");
      if (dateOfDeath > todayInLagos(now)) throw invalidDate("The date cannot be in the future.");

      return deps.uow(async (repos) => {
        const policy = await repos.policies.findById(policyId);
        const customer = policy && (await repos.customers.findById(policy.customerId));
        if (!policy || !customer) throw notFound("Policy");
        if (customer.userId === actor.id) throw forbidden(); // nobody handles their own policy
        if (policy.status === "TERMINATED") throw new AppError("INVALID_STATE", "This policy has already ended.");
        if (dateOfDeath < customer.dateOfBirth) throw invalidDate("The date is before the customer was born.");
        if (normalizePolicyNumber(confirmPolicyNumber) !== policy.policyNumber) {
          throw validationError("Please confirm the policy.", {
            confirmPolicyNumber: ["Type the policy number exactly as shown."],
          });
        }

        // A person dies, not a policy: another one left open would go on paying.
        const open = (await repos.policies.listByCustomer(customer.id))
          .filter((p) => p.status !== "TERMINATED")
          .sort((a, b) => (a.id < b.id ? -1 : 1)); // a fixed order, so two reports cannot deadlock
        // Another report finished while this one was starting.
        if (!open.some((p) => p.id === policy.id)) throw new AppError("CONFLICT", "This policy has just been ended.");
        let claimsRaised = 0;
        for (const p of open) {
          if (await end(repos, p, customer, actor, { dateOfDeath, now })) claimsRaised++;
        }

        // If the report is wrong, the customer is the one who can say so.
        await repos.notifications.create({
          userId: customer.userId,
          type: "policy.terminated",
          title: "Your policy has ended",
          body: `We have been told that the holder of policy ${policy.policyNumber} has died, so it has ended and payments have stopped. If this is a mistake, please contact us straight away.`,
        });
        return { policiesEnded: open.length, claimsRaised };
      });
    },
  };
}

/** Ends one policy. Returns whether it raised a claim. */
async function end(
  repos: Repositories,
  policy: PolicyRecord,
  customer: CustomerRecord,
  actor: CurrentUser,
  { dateOfDeath, now }: { dateOfDeath: IsoDate; now: Date },
): Promise<boolean> {
  const ended = await repos.policies.changeStatus({
    id: policy.id,
    expectedVersion: policy.version,
    from: policy.status,
    to: "TERMINATED",
    reason: "Death reported",
    actorId: actor.id,
    death: { terminatedAt: now, dateOfDeath, reportedById: actor.id },
  });
  if (!ended) throw new AppError("CONFLICT", "This policy was just updated. Please refresh and try again.");

  // Cancel first, then read: a payment a worker claimed in the meantime now shows as PROCESSING.
  const contributionsCancelled = await repos.contributions.cancelOpen(policy.id, ENDED);
  const payoutsCancelled = await repos.payouts.cancelOpen(policy.id, ENDED);
  const contributions = await repos.contributions.listByPolicy(policy.id);
  const payouts = await repos.payouts.listByPolicy(policy.id);
  const paymentsInFlight = [...contributions, ...payouts].filter((p) => p.status === "PROCESSING").length;

  // An application nobody paid for has nothing to claim.
  const raisesClaim = policy.activatedAt !== null || paymentsInFlight > 0;
  if (raisesClaim) {
    const payments = contributions
      .filter((c) => c.status === "PAID" && c.paidAt)
      .map((c) => ({ paidOn: todayInLagos(c.paidAt!), amountMinor: c.amountMinor }));
    let income = await repos.payouts.findSchedule(policy.id);
    if (!income && policy.activatedAt && dateOfDeath >= policy.payoutStartDate) {
      // Income was due but the job that fixes it had not run. Work it out the same way.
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
        payments,
        ILLUSTRATIVE_MAKEHAM,
      );
      income = {
        policyId: policy.id,
        fundAtPayoutStartMinor: fundMinor,
        monthlyAmountMinor: monthlyIncomeMinor,
        incomeEscalationBps: policy.incomeEscalationBps,
        firstPaymentDate: policy.payoutStartDate,
        mortalityTable: ILLUSTRATIVE_MAKEHAM.name,
      };
    }

    // Ids and figures only. Names and contact details stay here: the Claims System asks for them when it needs them.
    await repos.events.append({
      type: "ClaimRaised",
      policyId: policy.id,
      payload: {
        policyNumber: policy.policyNumber,
        customerId: customer.id,
        dateOfDeath,
        activatedOn: policy.activatedAt && todayInLagos(policy.activatedAt),
        ...settlementAtDeath({
          dateOfDeath,
          payoutStartDate: policy.payoutStartDate,
          guaranteedRateBps: policy.guaranteedRateBps,
          payments,
          income,
          payouts,
        }),
        paymentsInFlight,
        beneficiaries: policy.beneficiaries.map(({ id, shareBps }) => ({ id, shareBps })),
      },
    });
  }

  await repos.audit.append({
    actorId: actor.id,
    actorRole: actor.role,
    action: "policy.terminated",
    entityType: "policy",
    entityId: policy.id,
    metadata: {
      from: policy.status,
      to: "TERMINATED",
      reason: "DEATH",
      claimRaised: raisesClaim,
      contributionsCancelled,
      payoutsCancelled,
      paymentsInFlight,
    },
  });
  return raisesClaim;
}
