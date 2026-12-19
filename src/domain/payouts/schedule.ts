import { addMonths, compareDates, type IsoDate } from "../calendar";
import type { Kobo } from "../money";

/** The income fixed when a policy enters payout. */
export interface FixedIncome {
  /** The payout start date: always the first of a month. */
  firstPaymentDate: IsoDate;
  /** Income in the first year. */
  monthlyAmountMinor: Kobo;
  incomeEscalationBps: number;
}

export interface DuePayout {
  /** The first day of the month the payment covers, which is also the day it is paid. */
  periodStart: IsoDate;
  amountMinor: Kobo;
}

/** The amount of payment number `index` (0 is the first). A rising income steps up every 12 payments. */
export function incomeForPayment(firstYearMinor: Kobo, escalationBps: number, index: number): Kobo {
  return Math.floor(firstYearMinor * (1 + escalationBps / 10_000) ** Math.floor(index / 12));
}

/**
 * Every payment due from the start of income up to and including today. The full list, not
 * just this month's: the caller skips the ones it already has, so a missed cron run or a
 * lifted suspension is caught up without any special handling.
 */
export function payoutsDue(income: FixedIncome, today: IsoDate): DuePayout[] {
  const due: DuePayout[] = [];
  for (let k = 0; ; k++) {
    const periodStart = addMonths(income.firstPaymentDate, k);
    if (compareDates(periodStart, today) > 0) return due;
    due.push({
      periodStart,
      amountMinor: incomeForPayment(income.monthlyAmountMinor, income.incomeEscalationBps, k),
    });
  }
}

/** One policy, one month, one key. A unique constraint on it is what rules out a second payment. */
export function payoutKey(policyId: string, periodStart: IsoDate): string {
  return `payout:${policyId}:${periodStart.slice(0, 7)}`;
}
