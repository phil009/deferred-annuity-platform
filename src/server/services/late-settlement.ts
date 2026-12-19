import type { Repositories } from "../repositories";

interface SettledPayment {
  kind: "contribution" | "payout";
  /** Ids of the payout or contributions the provider answered about. */
  paymentIds: string[];
  amountMinor: number;
  outcome: "paid" | "failed";
  periodStart?: string;
}

/**
 * For a payment that was with the provider when its policy ended. The claim has already gone
 * out saying "one payment still unsettled"; this follows up with the answer, so the Claims
 * System can refund it or treat it as owed.
 *
 * Call it FIRST in the transaction that records the result: it locks the policy, so a death
 * report happens wholly before (and we tell the Claims System) or wholly after (and the
 * report counts the payment itself). Returns whether the policy had ended.
 */
export async function settledAfterTermination(
  repos: Repositories,
  policyId: string,
  payment: SettledPayment,
): Promise<boolean> {
  if ((await repos.policies.lockStatus(policyId)) !== "TERMINATED") return false;
  await repos.events.append({ type: "PaymentSettledAfterTermination", policyId, payload: { ...payment } });
  return true;
}
