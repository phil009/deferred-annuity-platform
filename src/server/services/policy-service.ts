import { ILLUSTRATIVE_MAKEHAM } from "@/domain/annuity/mortality";
import { payoutSchedulePreview, policyOutlook, type PolicyOutlook } from "@/domain/annuity/outlook";
import { can } from "@/domain/auth/permissions";
import { firstOfNextMonth, monthsBetween, todayInLagos, type IsoDate } from "@/domain/calendar";
import type { Kobo } from "@/domain/money";
import { incomeForPayment, payoutsDue, type DuePayout } from "@/domain/payouts/schedule";
import { assertAuthenticated, assertPermission, type CurrentUser } from "../auth/guards";
import { notFound } from "../errors";
import { describePaymentMethod, describePayoutAccount } from "../payments/mock-tokens";
import type { Repositories, UnitOfWork } from "../repositories";
import type { ContributionRecord } from "../repositories/contribution-repository";
import type { CustomerRecord } from "../repositories/customer-repository";
import type { PayoutRecord, PayoutScheduleRecord } from "../repositories/payout-repository";
import type { PolicyRecord } from "../repositories/policy-repository";
import type { ProofOfLifeRecord } from "../repositories/proof-of-life-repository";

export interface PolicySummary {
  policy: PolicyRecord;
  /** While saving: null until the policy is paid for, and again once the fund has bought an income. */
  outlook: PolicyOutlook | null;
  /** Once income has started. */
  income: IncomePosition | null;
}

export interface IncomePosition {
  schedule: PayoutScheduleRecord;
  /** Newest first. */
  payouts: PayoutRecord[];
  receivedMinor: Kobo;
  /** Due but not yet paid: held while suspended, or waiting for a retry. */
  owedMinor: Kobo;
  /** The next payment after today. */
  next: DuePayout;
}

export interface PolicyDetail extends PolicySummary {
  contributions: ContributionRecord[];
  /** The first year of income, from the latest projection. */
  payoutPreview: { date: IsoDate; amountMinor: Kobo }[];
  paymentMethod: string;
  payoutAccount: string;
  /** Newest first. */
  proofOfLife: ProofOfLifeRecord[];
  today: IsoDate;
}

/** Read side for policies. Every read checks who is asking. */
export interface PolicyService {
  listMine(actor: CurrentUser | null): Promise<PolicySummary[]>;
  /** For the owner, or staff with `policy:read:any`. Anyone else gets NOT_FOUND, never a hint that it exists. */
  getDetail(actor: CurrentUser | null, policyId: string): Promise<PolicyDetail>;
  myProfile(actor: CurrentUser | null): Promise<CustomerRecord | null>;
}

/** Payment tokens never leave the server: pages get a description instead. */
const redact = (policy: PolicyRecord): PolicyRecord => ({
  ...policy,
  paymentMethodToken: null,
  payoutAccountToken: null,
});

async function incomeFor(repos: Repositories, policy: PolicyRecord, today: IsoDate): Promise<IncomePosition | null> {
  const schedule = await repos.payouts.findSchedule(policy.id);
  if (!schedule) return null;
  const payouts = (await repos.payouts.listByPolicy(policy.id)).reverse();
  // Nothing falls due after the customer has died.
  const lastDay = policy.dateOfDeath ?? today;
  const receivedMinor = payouts.filter((p) => p.status === "PAID").reduce((sum, p) => sum + p.amountMinor, 0);
  // From the schedule, not the payout rows: months held by a suspension have no row yet.
  const dueMinor = payoutsDue(schedule, lastDay).reduce((sum, p) => sum + p.amountMinor, 0);
  const periodStart = firstOfNextMonth(today);
  return {
    schedule,
    payouts,
    receivedMinor,
    owedMinor: Math.max(0, dueMinor - receivedMinor),
    next: {
      periodStart,
      amountMinor: incomeForPayment(
        schedule.monthlyAmountMinor,
        schedule.incomeEscalationBps,
        monthsBetween(schedule.firstPaymentDate, periodStart),
      ),
    },
  };
}

export function createPolicyService(deps: { uow: UnitOfWork; clock: () => Date }): PolicyService {
  async function outlookFor(
    repos: Repositories,
    policy: PolicyRecord,
    contributions: ContributionRecord[],
    today: IsoDate,
  ): Promise<PolicyOutlook | null> {
    if (policy.status !== "ACTIVE_ACCUMULATING" || !policy.activatedAt) return null;
    const customer = await repos.customers.findById(policy.customerId);
    if (!customer) return null;
    const payments = contributions
      .filter((c) => c.status === "PAID" && c.paidAt)
      .map((c) => ({ paidOn: todayInLagos(c.paidAt!), amountMinor: c.amountMinor }));
    return policyOutlook(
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
      today,
      ILLUSTRATIVE_MAKEHAM,
    );
  }

  return {
    async listMine(actorInput) {
      const actor = assertPermission(actorInput, "policy:read:own");
      if (!actor.customerId) return [];
      const today = todayInLagos(deps.clock());
      return deps.uow(async (r) => {
        const policies = await r.policies.listByCustomer(actor.customerId!);
        return Promise.all(
          policies.map(async (policy) => ({
            policy: redact(policy),
            outlook: await outlookFor(r, policy, await r.contributions.listByPolicy(policy.id), today),
            income: await incomeFor(r, policy, today),
          })),
        );
      });
    },

    async getDetail(actorInput, policyId) {
      const actor = assertAuthenticated(actorInput);
      const today = todayInLagos(deps.clock());
      return deps.uow(async (r) => {
        const policy = await r.policies.findById(policyId);
        const isOwner =
          policy !== null &&
          can(actor.role, "policy:read:own") &&
          actor.customerId !== null &&
          policy.customerId === actor.customerId;
        if (!policy || !(isOwner || can(actor.role, "policy:read:any"))) throw notFound("Policy");

        const contributions = await r.contributions.listByPolicy(policy.id);
        const outlook = await outlookFor(r, policy, contributions, today);
        return {
          policy: redact(policy),
          contributions,
          outlook,
          income: await incomeFor(r, policy, today),
          proofOfLife: await r.proofOfLife.listByPolicy(policy.id),
          payoutPreview: outlook
            ? payoutSchedulePreview(
                policy.payoutStartDate,
                outlook.projectedMonthlyIncomeMinor,
                policy.incomeEscalationBps,
                12,
              )
            : [],
          paymentMethod: describePaymentMethod(policy.paymentMethodToken),
          payoutAccount: describePayoutAccount(policy.payoutAccountToken),
          today,
        };
      });
    },

    async myProfile(actorInput) {
      const actor = assertPermission(actorInput, "policy:buy");
      return deps.uow((r) => r.customers.findByUserId(actor.id));
    },
  };
}
