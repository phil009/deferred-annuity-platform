// Copied from ../claims-processing-system/src/server/annuity/events.ts, the validator the Claims System runs on
// every event we send. Kept here so CI can check our events against it without that repository.
// claims-contract.test.ts reports when the original has changed. Do not edit: copy it again.
import { z } from "zod";

/**
 * Events the annuity platform sends to POST /api/webhooks/annuity (contract version 1).
 * Unknown extra fields are dropped, so nothing we did not expect is stored.
 */
const kobo = z.number().int().nonnegative();
const date = z.iso.date();

const claimRaisedPayload = z
  .object({
    policyNumber: z.string().min(1).max(40),
    customerId: z.uuid(),
    dateOfDeath: date,
    activatedOn: date.nullable(),
    phase: z.enum(["SAVING", "INCOME"]),
    contributionsMinor: kobo,
    contributionsAfterDeathMinor: kobo,
    fundValueMinor: kobo.nullable(),
    incomePaidMinor: kobo,
    incomeOwedMinor: kobo,
    incomeOverpaidMinor: kobo,
    paymentsInFlight: z.number().int().nonnegative(),
    beneficiaries: z
      .array(z.object({ id: z.uuid(), shareBps: z.number().int().min(1).max(10_000) }))
      .min(1)
      .refine((bs) => bs.reduce((sum, b) => sum + b.shareBps, 0) === 10_000, "Shares must total 10000.")
      .refine((bs) => new Set(bs.map((b) => b.id)).size === bs.length, "Beneficiaries must be unique."),
  })
  .refine((p) => p.phase === "INCOME" || p.fundValueMinor !== null, "SAVING needs a fund value.");

export const paymentSettledPayload = z
  .object({
    kind: z.enum(["contribution", "payout"]),
    paymentIds: z.array(z.uuid()).min(1),
    amountMinor: kobo,
    outcome: z.enum(["paid", "failed"]),
    periodStart: date.optional(),
  })
  // Without its month we could not tell whether a payout was owed or overpaid.
  .refine((p) => p.kind !== "payout" || p.periodStart !== undefined, "A payout needs periodStart.");

const envelope = {
  version: z.literal(1),
  id: z.uuid(),
  occurredAt: z.iso.datetime({ offset: true }),
  policyId: z.uuid(),
};

export const annuityEventSchema = z.discriminatedUnion("type", [
  z.object({ ...envelope, type: z.literal("ClaimRaised"), payload: claimRaisedPayload }),
  z.object({
    ...envelope,
    type: z.literal("PaymentSettledAfterTermination"),
    payload: paymentSettledPayload,
  }),
]);

export type AnnuityEvent = z.infer<typeof annuityEventSchema>;
export type ClaimRaised = Extract<AnnuityEvent, { type: "ClaimRaised" }>;
