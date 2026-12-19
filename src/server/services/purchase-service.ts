import { todayInLagos, type IsoDate } from "@/domain/calendar";
import { formatNaira, type Kobo } from "@/domain/money";
import { PRODUCT } from "@/domain/annuity/product";
import { assertPermission, type CurrentUser } from "../auth/guards";
import { AppError, isAppError, notFound, validationError } from "../errors";
import type { KycVerifier } from "../kyc/kyc-verifier";
import type { ChargeResult, PaymentGateway } from "../payments/payment-gateway";
import type { Repositories, UnitOfWork } from "../repositories";
import type { CustomerRecord } from "../repositories/customer-repository";
import type { BeneficiaryInput, PolicyRecord } from "../repositories/policy-repository";
import { settledAfterTermination } from "./late-settlement";
import { priceWithCurrentRate, type Features } from "./pricing";

export interface KycInput {
  fullName: string;
  dateOfBirth: IsoDate;
  phone: string;
  addressLine: string;
  city: string;
  state: string;
  nin: string;
}

export interface ApplicationInput {
  plan: {
    lumpSumMinor: Kobo;
    monthlyContributionMinor: Kobo;
    payoutStartDate: IsoDate;
    incomeEscalationBps: number;
    contributionDay: number;
  };
  beneficiaries: BeneficiaryInput[];
  /** Required the first time a customer applies; ignored once they have a verified profile. */
  kyc?: KycInput;
}

export interface PurchaseService {
  /** KYC (first time only), server-side re-pricing, and a policy in Quoted status. */
  submitApplication(actor: CurrentUser | null, input: ApplicationInput): Promise<PolicyRecord>;
  /** The customer accepts the quote: Quoted → Pending Payment, and the first contributions fall due. */
  acceptQuote(actor: CurrentUser | null, policyId: string): Promise<PolicyRecord>;
  /** Collects the first payment: Pending Payment → Active (Accumulating). */
  payInitial(actor: CurrentUser | null, policyId: string, paymentMethodToken: string): Promise<PolicyRecord>;
  /**
   * System job: finishes a first payment whose outcome was unknown (provider timeout, crash)
   * by repeating the same charge request. Returns the policy if it was activated.
   */
  reconcileInitialPayment(policyId: string): Promise<PolicyRecord | null>;
}

export interface PurchaseDeps {
  uow: UnitOfWork;
  clock: () => Date;
  features: () => Features;
  payments: PaymentGateway;
  kyc: KycVerifier;
  hashNin: (nin: string) => string;
  newPolicyNumber: () => string;
}

/** Stops one customer piling up unpaid applications. */
export const MAX_OPEN_APPLICATIONS = 3;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Loads a policy for its owner. Anyone else gets NOT_FOUND, so policy ids cannot be probed. */
async function ownedPolicy(repos: Repositories, actor: CurrentUser, policyId: string): Promise<PolicyRecord> {
  const policy = await repos.policies.findById(policyId);
  if (!policy || actor.customerId === null || policy.customerId !== actor.customerId) throw notFound("Policy");
  return policy;
}

export function createPurchaseService(deps: PurchaseDeps): PurchaseService {
  return {
    async submitApplication(actorInput, input) {
      const actor = assertPermission(actorInput, "policy:buy");
      const now = deps.clock();

      // Identity check first. It calls an outside provider, so it runs before (not inside) the transaction.
      const existing = await deps.uow((r) => r.customers.findByUserId(actor.id));
      let newCustomer: (KycInput & { ninHash: string }) | null = null;
      if (!existing) {
        if (!input.kyc) {
          throw validationError("Please complete your identity details.", { fullName: ["Enter your full name."] });
        }
        const ninHash = deps.hashNin(input.kyc.nin);
        if (await deps.uow((r) => r.customers.existsByNinHash(ninHash))) {
          throw new AppError("CONFLICT", "We could not open a profile with these details. Please contact support.");
        }
        const check = await deps.kyc.verify(input.kyc);
        if (check.status !== "VERIFIED") {
          await deps.uow((r) =>
            r.audit.append({
              actorId: actor.id,
              actorRole: actor.role,
              action: "customer.kyc_rejected",
              entityType: "user",
              entityId: actor.id,
              metadata: { reason: check.reason },
            }),
          );
          throw validationError("We could not verify your identity. Check your details match your NIN record.", {
            nin: ["These details could not be verified."],
          });
        }
        newCustomer = { ...input.kyc, ninHash };
      } else if (existing.kycStatus !== "VERIFIED") {
        throw new AppError("INVALID_STATE", "Your identity check is not complete. Please contact support.");
      }

      return deps.uow(async (repos) => {
        let customer: CustomerRecord;
        if (newCustomer) {
          customer = await createCustomer(repos, actor, newCustomer);
        } else {
          customer = existing!;
        }

        const held = await repos.policies.listByCustomer(customer.id);
        if (held.some((p) => p.terminationReason === "DEATH")) {
          throw new AppError("INVALID_STATE", "We cannot open a new policy on this account. Please contact us.");
        }
        if ((await repos.policies.countOpenApplications(customer.id)) >= MAX_OPEN_APPLICATIONS) {
          throw new AppError(
            "INVALID_STATE",
            "You have several unfinished applications. Complete or let one expire before starting another.",
          );
        }

        // The binding price: the customer's verified date of birth and today's guaranteed rate.
        const quote = await priceWithCurrentRate(
          repos,
          now,
          {
            valuationDate: todayInLagos(now),
            dateOfBirth: customer.dateOfBirth,
            ...input.plan,
          },
          deps.features(),
          {
            dateOfBirth: "dateOfBirth",
            lumpSumMinor: "lumpSum",
            monthlyContributionMinor: "monthlyContribution",
            payoutStartDate: "payoutStartMonth",
          },
        );

        const policy = await repos.policies.createQuoted({
          policyNumber: deps.newPolicyNumber(),
          customerId: customer.id,
          ...input.plan,
          guaranteedRateBps: quote.guaranteedRateBps,
          beneficiaries: input.beneficiaries,
          actorId: actor.id,
          quote: {
            dateOfBirth: customer.dateOfBirth,
            ...input.plan,
            guaranteedRateBps: quote.guaranteedRateBps,
            projectedFundMinor: quote.projectedFundMinor,
            projectedMonthlyIncomeMinor: quote.projectedMonthlyIncomeMinor,
            mortalityTable: quote.mortalityTable,
            expiresAt: new Date(now.getTime() + PRODUCT.quoteValidityDays * DAY_MS),
          },
        });

        await repos.audit.append({
          actorId: actor.id,
          actorRole: actor.role,
          action: "policy.quoted",
          entityType: "policy",
          entityId: policy.id,
          metadata: {
            policyNumber: policy.policyNumber,
            lumpSumMinor: policy.lumpSumMinor,
            monthlyContributionMinor: policy.monthlyContributionMinor,
            payoutStartDate: policy.payoutStartDate,
            guaranteedRateBps: policy.guaranteedRateBps,
            projectedMonthlyIncomeMinor: quote.projectedMonthlyIncomeMinor,
          },
        });
        return policy;
      });
    },

    async acceptQuote(actorInput, policyId) {
      const actor = assertPermission(actorInput, "policy:buy");
      const now = deps.clock();

      return deps.uow(async (repos) => {
        const policy = await ownedPolicy(repos, actor, policyId);
        if (policy.status === "PENDING_PAYMENT") return policy; // a repeated click is harmless
        if (policy.status !== "QUOTED") throw new AppError("INVALID_STATE", "This quote can no longer be accepted.");
        if (!policy.quote || policy.quote.expiresAt <= now) {
          throw new AppError("INVALID_STATE", "This quote has expired. Please start a new application.");
        }

        const updated = await repos.policies.changeStatus({
          id: policy.id,
          expectedVersion: policy.version,
          from: "QUOTED",
          to: "PENDING_PAYMENT",
          reason: "Quote accepted by customer",
          actorId: actor.id,
        });
        if (!updated) throw new AppError("CONFLICT", "This policy was just updated. Please refresh and try again.");

        const today = todayInLagos(now);
        const initial = [];
        if (policy.lumpSumMinor > 0) {
          initial.push({
            policyId: policy.id,
            type: "LUMP_SUM" as const,
            amountMinor: policy.lumpSumMinor,
            dueDate: today,
            idempotencyKey: `contribution:${policy.id}:initial`,
          });
        }
        if (policy.monthlyContributionMinor > 0) {
          initial.push({
            policyId: policy.id,
            type: "MONTHLY" as const,
            amountMinor: policy.monthlyContributionMinor,
            dueDate: today,
            idempotencyKey: `contribution:${policy.id}:${today.slice(0, 7)}`,
          });
        }
        await repos.contributions.createMany(initial);

        await repos.audit.append({
          actorId: actor.id,
          actorRole: actor.role,
          action: "policy.quote_accepted",
          entityType: "policy",
          entityId: policy.id,
          metadata: { from: "QUOTED", to: "PENDING_PAYMENT" },
        });
        return updated;
      });
    },

    async payInitial(actorInput, policyId, paymentMethodToken) {
      const actor = assertPermission(actorInput, "policy:buy");

      // 1. Claim the amounts due in a short transaction. Only one request can claim them,
      //    so a double-click or two open tabs cannot charge the customer twice.
      const claim = await deps.uow(async (repos) => {
        const policy = await ownedPolicy(repos, actor, policyId);
        if (policy.status === "ACTIVE_ACCUMULATING") return { kind: "already_paid", policy } as const;
        if (policy.status !== "PENDING_PAYMENT") {
          throw new AppError("INVALID_STATE", "This policy is not awaiting payment.");
        }
        const due = (await repos.contributions.listByPolicy(policy.id)).filter(
          (c) => c.status === "SCHEDULED" || c.status === "FAILED",
        );
        const claimed = due.length === 0 ? 0 : await repos.contributions.claim(due.map((c) => c.id));
        if (due.length === 0 || claimed !== due.length) {
          throw new AppError("CONFLICT", "A payment for this policy is already being processed.");
        }
        // Kept before charging, so a payment with an unknown outcome can be resumed with it.
        await repos.policies.setPaymentMethod(policy.id, paymentMethodToken);
        return {
          kind: "claimed",
          policy,
          ids: due.map((c) => c.id),
          amountMinor: due.reduce((sum, c) => sum + c.amountMinor, 0),
          attempt: Math.max(...due.map((c) => c.attemptCount)) + 1,
        } as const;
      });
      if (claim.kind === "already_paid") return claim.policy; // paying again is harmless

      return chargeInitial(
        deps,
        { ...claim, paymentMethodToken },
        { id: actor.id, role: actor.role, userId: actor.id },
      );
    },

    async reconcileInitialPayment(policyId) {
      const now = deps.clock();
      const claim = await deps.uow(async (repos) => {
        const policy = await repos.policies.findById(policyId);
        // Also when the application has since ended: the money may have been taken.
        const unanswered = policy?.status === "PENDING_PAYMENT" || policy?.status === "TERMINATED";
        if (!policy || !unanswered || policy.activatedAt || !policy.paymentMethodToken) return null;
        const stuck = (await repos.contributions.listByPolicy(policyId)).filter((c) => c.status === "PROCESSING");
        if (stuck.length === 0) return null;
        const staleBefore = new Date(now.getTime() - STALE_PROCESSING_MS);
        for (const c of stuck) {
          if (!(await repos.contributions.reclaimStale(c.id, staleBefore))) return null; // still in flight
        }
        const customer = await repos.customers.findById(policy.customerId);
        return {
          policy,
          ids: stuck.map((c) => c.id),
          amountMinor: stuck.reduce((sum, c) => sum + c.amountMinor, 0),
          // The same attempt number, so the same idempotency key: the provider replays its answer.
          attempt: Math.max(...stuck.map((c) => c.attemptCount)),
          paymentMethodToken: policy.paymentMethodToken,
          userId: customer!.userId,
        };
      });
      if (!claim) return null;
      try {
        return await chargeInitial(deps, claim, { id: null, role: null, userId: claim.userId });
      } catch (e) {
        if (isAppError(e) && e.code === "PAYMENT_FAILED") return null; // declined: recorded, customer can retry
        throw e;
      }
    },
  };
}

/** Stuck in PROCESSING this long means the request that started the charge has died. */
export const STALE_PROCESSING_MS = 15 * 60 * 1000;

interface InitialClaim {
  policy: PolicyRecord;
  ids: string[];
  amountMinor: Kobo;
  attempt: number;
  paymentMethodToken: string;
}

/**
 * Charges the claimed first payment and records the outcome. The charge runs outside any
 * transaction, so a slow provider cannot hold database locks.
 */
async function chargeInitial(
  deps: PurchaseDeps,
  claim: InitialClaim,
  actor: { id: string | null; role: CurrentUser["role"] | null; userId: string },
): Promise<PolicyRecord> {
  const policyId = claim.policy.id;
  // Unique per attempt: a retry after a decline is a new charge, a resumed attempt is the same one.
  const idempotencyKey = `payment:${policyId}:initial:${claim.attempt}`;

  let result: ChargeResult;
  try {
    result = await deps.payments.charge({
      idempotencyKey,
      amountMinor: claim.amountMinor,
      currency: "NGN",
      paymentMethodToken: claim.paymentMethodToken,
      description: `First payment for policy ${claim.policy.policyNumber}`,
    });
  } catch (error) {
    // The provider may or may not have taken the money. Treating this as a failure and retrying
    // with a new key could charge twice, so the contributions stay PROCESSING and a
    // reconciliation job repeats this exact request (same key) later.
    await deps.uow((repos) =>
      repos.audit.append({
        actorId: actor.id,
        actorRole: actor.role,
        action: "payment.outcome_unknown",
        entityType: "policy",
        entityId: policyId,
        metadata: { idempotencyKey, amountMinor: claim.amountMinor },
      }),
    );
    console.error("payment provider error", error);
    throw new AppError(
      "UNAVAILABLE",
      "We could not confirm your payment with the provider. Please do not pay again: we will check and update your policy shortly.",
    );
  }

  if (result.status === "declined") {
    await deps.uow(async (repos) => {
      const policyEnded = await settledAfterTermination(repos, policyId, {
        kind: "contribution",
        paymentIds: claim.ids,
        amountMinor: claim.amountMinor,
        outcome: "failed",
      });
      await repos.contributions.markFailed(claim.ids, result.reason);
      if (policyEnded) await repos.contributions.cancelOpen(policyId, result.reason);
      await repos.audit.append({
        actorId: actor.id,
        actorRole: actor.role,
        action: "payment.declined",
        entityType: "policy",
        entityId: policyId,
        metadata: { idempotencyKey, amountMinor: claim.amountMinor, reason: result.reason },
      });
    });
    throw new AppError("PAYMENT_FAILED", `Your payment was declined (${result.reason}). You can try again.`);
  }

  return deps.uow(async (repos) => {
    const paidAt = deps.clock();
    const policyEnded = await settledAfterTermination(repos, policyId, {
      kind: "contribution",
      paymentIds: claim.ids,
      amountMinor: claim.amountMinor,
      outcome: "paid",
    });
    await repos.contributions.markPaid(claim.ids, { providerReference: result.providerReference, paidAt });
    await repos.audit.append({
      actorId: actor.id,
      actorRole: actor.role,
      action: "payment.succeeded",
      entityType: "policy",
      entityId: policyId,
      metadata: { idempotencyKey, amountMinor: claim.amountMinor, providerReference: result.providerReference },
    });
    if (policyEnded) return (await repos.policies.findById(policyId))!; // recorded for a refund, not activated
    const activated = await repos.policies.changeStatus({
      id: policyId,
      expectedVersion: claim.policy.version,
      from: "PENDING_PAYMENT",
      to: "ACTIVE_ACCUMULATING",
      reason: "First payment received",
      actorId: actor.id,
      activatedAt: paidAt,
    });
    if (!activated) {
      // Money was taken but the policy changed underneath us: leave it for operations to reconcile.
      throw new AppError("CONFLICT", "Your payment was received but your policy needs a manual check.");
    }
    await repos.audit.append({
      actorId: actor.id,
      actorRole: actor.role,
      action: "policy.activated",
      entityType: "policy",
      entityId: policyId,
      metadata: { from: "PENDING_PAYMENT", to: "ACTIVE_ACCUMULATING" },
    });
    await repos.notifications.create({
      userId: actor.userId,
      type: "policy.activated",
      title: `Policy ${activated.policyNumber} is active`,
      body: `We received your payment of ${formatNaira(claim.amountMinor)}. Your plan is now growing at a guaranteed ${(activated.guaranteedRateBps / 100).toFixed(2)}% a year.`,
    });
    return activated;
  });
}

async function createCustomer(
  repos: Repositories,
  actor: CurrentUser,
  kyc: KycInput & { ninHash: string },
): Promise<CustomerRecord> {
  // Re-check inside the transaction: two simultaneous first applications must not create two profiles.
  const raced = await repos.customers.findByUserId(actor.id);
  if (raced) return raced;
  const customer = await repos.customers.create({
    userId: actor.id,
    fullName: kyc.fullName,
    dateOfBirth: kyc.dateOfBirth,
    phone: kyc.phone,
    addressLine: kyc.addressLine,
    city: kyc.city,
    state: kyc.state,
    ninHash: kyc.ninHash,
    ninLast4: kyc.nin.slice(-4),
    kycStatus: "VERIFIED",
  });
  // No personal data in the audit log: it is append-only and cannot be erased later.
  await repos.audit.append({
    actorId: actor.id,
    actorRole: actor.role,
    action: "customer.kyc_verified",
    entityType: "customer",
    entityId: customer.id,
    metadata: { provider: "mock" },
  });
  return customer;
}
