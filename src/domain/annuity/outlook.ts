/**
 * A live policy's position and outlook, from what has actually been paid.
 *
 * - Fund value: each payment grows at the guaranteed rate for every whole month since it
 *   was paid (rounded to the kobo per payment). Missed or late contributions are therefore
 *   reflected automatically.
 * - Projection: from today's value, assuming the remaining scheduled contributions are paid,
 *   using the same monthly crediting as the quote. On the activation day it reproduces the
 *   original quote exactly (tested), so the dashboard and the quote never disagree.
 *
 * Pure: the caller passes today's date and the paid contributions.
 */
import { addMonths, compareDates, monthsBetween, type IsoDate } from "../calendar";
import { monthlyDueDates } from "../contributions/schedule";
import type { Kobo } from "../money";
import { incomeForPayment } from "../payouts/schedule";
import { annuityFactor, monthlyIncomeFor, monthlyRateFromAnnualBps, type ProjectionPoint } from "./engine";
import type { MortalityBasis } from "./mortality";

export interface Payment {
  paidOn: IsoDate;
  amountMinor: Kobo;
}

export interface PolicyTerms {
  activatedOn: IsoDate;
  lumpSumMinor: Kobo;
  monthlyContributionMinor: Kobo;
  contributionDay: number;
  guaranteedRateBps: number;
  incomeEscalationBps: number;
  payoutStartDate: IsoDate;
  dateOfBirth: IsoDate;
}

export interface PolicyOutlook {
  paidInMinor: Kobo;
  fundValueMinor: Kobo;
  projectedFundMinor: Kobo;
  projectedMonthlyIncomeMinor: Kobo;
  /** Monthly, from activation to today. */
  history: ProjectionPoint[];
  /** Yearly, from today to the payout start. Empty once income has started. */
  projection: ProjectionPoint[];
}

export function fundValue(payments: Payment[], guaranteedRateBps: number, asOf: IsoDate): Kobo {
  return valueAt(
    payments.filter((p) => compareDates(p.paidOn, asOf) <= 0),
    guaranteedRateBps,
    asOf,
  );
}

/** Values payments at a date; payments made after it count at face value (no growth yet). */
function valueAt(payments: Payment[], guaranteedRateBps: number, asOf: IsoDate): Kobo {
  const growth = 1 + monthlyRateFromAnnualBps(guaranteedRateBps);
  let total = 0;
  for (const p of payments) {
    total += Math.round(p.amountMinor * growth ** Math.max(0, monthsBetween(p.paidOn, asOf)));
  }
  return total;
}

export interface ForwardInput {
  openingFundMinor: Kobo;
  monthlyContributionMinor: Kobo;
  months: number;
  /** Contributions still to be collected before the payout start. */
  contributionsRemaining: number;
  guaranteedRateBps: number;
}

/** Same crediting as the quote: contributions at the start of a month, interest at its end. */
export function projectForward(input: ForwardInput) {
  const rate = monthlyRateFromAnnualBps(input.guaranteedRateBps);
  const firstPayingMonth = input.months - Math.min(input.contributionsRemaining, input.months);
  let fund = input.openingFundMinor;
  let contributed = 0;
  const months: { contributedMinor: Kobo; fundMinor: Kobo }[] = [];
  for (let m = 0; m < input.months; m++) {
    if (m >= firstPayingMonth) {
      fund += input.monthlyContributionMinor;
      contributed += input.monthlyContributionMinor;
    }
    fund += Math.round(fund * rate);
    months.push({ contributedMinor: contributed, fundMinor: fund });
  }
  return { fundMinor: fund, contributedMinor: contributed, months };
}

export function policyOutlook(
  terms: PolicyTerms,
  payments: Payment[],
  today: IsoDate,
  mortality: MortalityBasis,
): PolicyOutlook {
  const paid = payments.filter((p) => compareDates(p.paidOn, today) <= 0);
  const paidInMinor = paid.reduce((sum, p) => sum + p.amountMinor, 0);
  const fundValueMinor = fundValue(paid, terms.guaranteedRateBps, today);

  const history: ProjectionPoint[] = [];
  for (let k = 0; ; k++) {
    const date = addMonths(terms.activatedOn, k);
    if (compareDates(date, today) > 0) break;
    history.push(pointAt(paid, terms.guaranteedRateBps, date));
  }
  if (history.at(-1)?.date !== today) history.push(pointAt(paid, terms.guaranteedRateBps, today));

  // Project from the latest monthly anniversary of activation, not from today: interest is
  // credited in whole months from activation, so elapsed + remaining months always add up to
  // the term the customer was quoted for, whatever day of the month it is.
  const anchor = addMonths(terms.activatedOn, Math.max(0, monthsBetween(terms.activatedOn, today)));
  const months = Math.max(0, monthsBetween(anchor, terms.payoutStartDate));
  const incomeStarted = compareDates(today, terms.payoutStartDate) >= 0;
  let projectedFundMinor = fundValueMinor;
  const projection: ProjectionPoint[] = [];

  if (!incomeStarted) {
    const remaining =
      terms.monthlyContributionMinor > 0
        ? monthlyDueDates(terms, { after: today, until: terms.payoutStartDate }).length
        : 0;
    const forward = projectForward({
      // Everything paid so far; payments since the anniversary join at face value.
      openingFundMinor: valueAt(paid, terms.guaranteedRateBps, anchor),
      monthlyContributionMinor: terms.monthlyContributionMinor,
      months,
      contributionsRemaining: remaining,
      guaranteedRateBps: terms.guaranteedRateBps,
    });
    projectedFundMinor = forward.fundMinor;
    projection.push({ date: today, contributedMinor: paidInMinor, fundMinor: fundValueMinor });
    forward.months.forEach((point, index) => {
      const month = index + 1;
      if (month % 12 === 0 || month === months) {
        projection.push({
          date: addMonths(anchor, month),
          contributedMinor: paidInMinor + point.contributedMinor,
          fundMinor: point.fundMinor,
        });
      }
    });
  }

  const factor = payoutFactor(terms, mortality);

  return {
    paidInMinor,
    fundValueMinor,
    projectedFundMinor,
    projectedMonthlyIncomeMinor: monthlyIncomeFor(projectedFundMinor, factor),
    history,
    projection,
  };
}

function payoutFactor(terms: PolicyTerms, mortality: MortalityBasis): number {
  return annuityFactor({
    age: monthsBetween(terms.dateOfBirth, terms.payoutStartDate) / 12,
    guaranteedRateBps: terms.guaranteedRateBps,
    incomeEscalationBps: terms.incomeEscalationBps,
    mortality,
  });
}

/**
 * The moment the projection becomes a promise: the fund on the payout start date, and the
 * monthly income it buys for life. Valued on that date whatever day the job runs, so a late
 * run never changes anyone's income. A contribution received after it counts at face value.
 */
export function incomeAtPayoutStart(
  terms: PolicyTerms,
  payments: Payment[],
  mortality: MortalityBasis,
): { fundMinor: Kobo; monthlyIncomeMinor: Kobo } {
  const fundMinor = valueAt(payments, terms.guaranteedRateBps, terms.payoutStartDate);
  return { fundMinor, monthlyIncomeMinor: monthlyIncomeFor(fundMinor, payoutFactor(terms, mortality)) };
}

function pointAt(payments: Payment[], rateBps: number, date: IsoDate): ProjectionPoint {
  return {
    date,
    contributedMinor: payments.filter((p) => compareDates(p.paidOn, date) <= 0).reduce((s, p) => s + p.amountMinor, 0),
    fundMinor: fundValue(payments, rateBps, date),
  };
}

/** The first `count` income payments. A rising income steps up every 12 payments. */
export function payoutSchedulePreview(
  firstPaymentDate: IsoDate,
  monthlyIncomeMinor: Kobo,
  incomeEscalationBps: number,
  count: number,
): { date: IsoDate; amountMinor: Kobo }[] {
  return Array.from({ length: count }, (_, k) => ({
    date: addMonths(firstPaymentDate, k),
    amountMinor: incomeForPayment(monthlyIncomeMinor, incomeEscalationBps, k),
  }));
}
