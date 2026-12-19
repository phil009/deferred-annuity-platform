import { fundValue, type Payment } from "../annuity/outlook";
import { compareDates, type IsoDate } from "../calendar";
import type { Kobo } from "../money";
import { payoutsDue, type FixedIncome } from "../payouts/schedule";

export interface SettlementInput {
  dateOfDeath: IsoDate;
  payoutStartDate: IsoDate;
  guaranteedRateBps: number;
  /** Contributions actually received. */
  payments: Payment[];
  /** Null if the customer died before any income was worked out. */
  income: FixedIncome | null;
  payouts: { periodStart: IsoDate; amountMinor: Kobo; status: string }[];
}

/** The facts the Claims System needs. What beneficiaries are paid is its decision, not ours. */
export interface Settlement {
  phase: "SAVING" | "INCOME";
  contributionsMinor: Kobo;
  /** Collected after the death, so due back. Not part of the fund value. */
  contributionsAfterDeathMinor: Kobo;
  /** On the date of death. Null once the fund has bought an income. */
  fundValueMinor: Kobo | null;
  incomePaidMinor: Kobo;
  /** Months the customer lived to see but was not paid for. */
  incomeOwedMinor: Kobo;
  /** Months paid after the death, because nobody had told us. */
  incomeOverpaidMinor: Kobo;
}

const total = (items: { amountMinor: Kobo }[]) => items.reduce((sum, i) => sum + i.amountMinor, 0);

/**
 * Where a policy stood on the day its customer died. Everything is measured at the date of
 * death rather than the date of the report, so reporting late changes nobody's entitlement.
 * Owed and overpaid are kept apart: whether to offset them is for a claims officer.
 */
export function settlementAtDeath(input: SettlementInput): Settlement {
  const { dateOfDeath, income } = input;
  const saving = compareDates(dateOfDeath, input.payoutStartDate) < 0;
  const before = input.payments.filter((p) => compareDates(p.paidOn, dateOfDeath) <= 0);
  const paid = input.payouts.filter((p) => p.status === "PAID");

  // A transfer whose outcome is unknown is neither paid nor owed until it settles.
  const handled = new Set(
    input.payouts.filter((p) => p.status === "PAID" || p.status === "PROCESSING").map((p) => p.periodStart),
  );
  const earned = income && !saving ? payoutsDue(income, dateOfDeath) : [];

  return {
    phase: saving ? "SAVING" : "INCOME",
    contributionsMinor: total(before),
    contributionsAfterDeathMinor: total(input.payments) - total(before),
    fundValueMinor: saving ? fundValue(before, input.guaranteedRateBps, dateOfDeath) : null,
    incomePaidMinor: total(paid),
    incomeOwedMinor: total(earned.filter((m) => !handled.has(m.periodStart))),
    incomeOverpaidMinor: total(paid.filter((p) => compareDates(p.periodStart, dateOfDeath) > 0)),
  };
}
