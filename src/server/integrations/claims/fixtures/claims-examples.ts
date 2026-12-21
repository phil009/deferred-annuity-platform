// Copied from ../claims-processing-system/tests/fixtures/annuity-events.ts: the examples the Claims
// System was built against. claims-contract.test.ts reports when the original has changed.
import { randomUUID } from "node:crypto";

/** The payloads agreed with the annuity platform, with the illustrative values from the brief. */
export const IDS = {
  policy: "0193b0a0-0000-7000-8000-000000000001",
  customer: "0193b0a0-0000-7000-8000-000000000002",
  spouse: "0193b0a0-0000-7000-8000-00000000000a",
  child: "0193b0a0-0000-7000-8000-00000000000b",
};
export const POLICY_NUMBER = "LCA-7K3M-Q9PX";

export const claimRaised = (
  payload: Record<string, unknown> = {},
  envelope: Record<string, unknown> = {},
) => ({
  version: 1,
  id: randomUUID(),
  type: "ClaimRaised",
  occurredAt: "2026-12-10T09:00:00.000Z",
  policyId: IDS.policy,
  payload: {
    policyNumber: POLICY_NUMBER,
    customerId: IDS.customer,
    dateOfDeath: "2026-12-01",
    activatedOn: "2024-06-19",
    phase: "SAVING",
    contributionsMinor: 420000000,
    contributionsAfterDeathMinor: 4000000,
    fundValueMinor: 480000000,
    incomePaidMinor: 0,
    incomeOwedMinor: 0,
    incomeOverpaidMinor: 0,
    paymentsInFlight: 0,
    beneficiaries: [
      { id: IDS.spouse, shareBps: 6000 },
      { id: IDS.child, shareBps: 4000 },
    ],
    ...payload,
  },
  ...envelope,
});

export const paymentSettled = (payload: Record<string, unknown> = {}) => ({
  version: 1,
  id: randomUUID(),
  type: "PaymentSettledAfterTermination",
  occurredAt: "2026-12-11T09:00:00.000Z",
  policyId: IDS.policy,
  payload: {
    kind: "payout",
    paymentIds: [randomUUID()],
    amountMinor: 10000000,
    outcome: "paid",
    periodStart: "2026-12-01",
    ...payload,
  },
});

export const policyDetails = {
  policyId: IDS.policy,
  policyholder: { id: IDS.customer, fullName: "Bola Adeyemi", dateOfBirth: "1960-02-03" },
  beneficiaries: [
    { id: IDS.spouse, fullName: "Bisi Adeyemi", relationship: "Spouse" },
    { id: IDS.child, fullName: "Tobi Adeyemi", relationship: "Child" },
  ],
};
