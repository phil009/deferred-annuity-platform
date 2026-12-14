/**
 * The annuity calculation engine. Pure functions only: no framework, database or clock.
 * Everything it needs (including "today") is passed in, so every figure is reproducible
 * and every rule is unit-tested.
 *
 * Accumulation: contributions are paid at the start of each month (the lump sum and the
 * first monthly contribution on day one) and earn the guaranteed annual rate, credited
 * monthly at the equivalent monthly rate and rounded to the kobo, like a policy ledger.
 * A part-month before income starts earns nothing, which errs on the customer-safe side.
 *
 * Payout: the fund buys a monthly life annuity paid in advance, priced with the
 * guaranteed rate and the mortality basis. Income is rounded down to the kobo so the
 * fund always covers what is promised.
 */
import { addMonths, compareDates, isFirstOfMonth, isValidIsoDate, monthsBetween, wholeYearsBetween } from "../calendar";
import type { IsoDate } from "../calendar";
import { isMinorUnits, type Kobo } from "../money";
import { survivalProbability, type MortalityBasis } from "./mortality";
import { PRODUCT } from "./product";

export interface PricingBasis {
  guaranteedRateBps: number;
  mortality: MortalityBasis;
}

export interface QuoteInput {
  /** The day the quote is priced: today in Lagos. */
  valuationDate: IsoDate;
  dateOfBirth: IsoDate;
  lumpSumMinor: Kobo;
  monthlyContributionMinor: Kobo;
  /** First income payment; must be the first of a month. */
  payoutStartDate: IsoDate;
  /** Yearly income increase. 0 for a level income. */
  incomeEscalationBps?: number;
}

export type QuoteIssueCode =
  | "INVALID_DATE"
  | "INVALID_AMOUNT"
  | "NO_CONTRIBUTION"
  | "LUMP_SUM_OUT_OF_RANGE"
  | "MONTHLY_CONTRIBUTION_OUT_OF_RANGE"
  | "PAYOUT_START_IN_PAST"
  | "PAYOUT_START_NOT_MONTH_START"
  | "DEFERRAL_TOO_SHORT"
  | "ENTRY_AGE_OUT_OF_RANGE"
  | "PAYOUT_AGE_OUT_OF_RANGE"
  | "ESCALATION_NOT_ALLOWED";

export interface QuoteIssue {
  code: QuoteIssueCode;
  field: keyof QuoteInput;
  message: string;
}

export interface ProjectionPoint {
  date: IsoDate;
  contributedMinor: Kobo;
  fundMinor: Kobo;
}

export interface QuoteResult {
  accumulationMonths: number;
  totalContributionsMinor: Kobo;
  projectedFundMinor: Kobo;
  projectedMonthlyIncomeMinor: Kobo;
  /** Age in years (to the month) when income starts. */
  ageAtPayoutStart: number;
  /** Present value of 1 kobo a month for life: fund ÷ factor = monthly income. */
  annuityFactor: number;
  guaranteedRateBps: number;
  incomeEscalationBps: number;
  mortalityTable: string;
  /** Yearly points from the valuation date to the end of saving, for charts. */
  projection: ProjectionPoint[];
}

export type QuoteOutcome = { ok: true; quote: QuoteResult } | { ok: false; issues: QuoteIssue[] };

// ───────────────────────────── Building blocks ─────────────────────────────

/** The monthly rate that compounds to the annual rate: (1 + r)^(1/12) − 1. */
export function monthlyRateFromAnnualBps(annualBps: number): number {
  return annualBps === 0 ? 0 : (1 + annualBps / 10_000) ** (1 / 12) - 1;
}

export interface AccumulationInput {
  lumpSumMinor: Kobo;
  monthlyContributionMinor: Kobo;
  months: number;
  guaranteedRateBps: number;
}

export interface AccumulationResult {
  fundMinor: Kobo;
  contributedMinor: Kobo;
  /** Position at the end of each month. */
  months: { contributedMinor: Kobo; fundMinor: Kobo }[];
}

export function projectAccumulation(input: AccumulationInput): AccumulationResult {
  const rate = monthlyRateFromAnnualBps(input.guaranteedRateBps);
  let fund = 0;
  let contributed = 0;
  const months: AccumulationResult["months"] = [];

  for (let m = 0; m < input.months; m++) {
    const paidIn = (m === 0 ? input.lumpSumMinor : 0) + input.monthlyContributionMinor;
    contributed += paidIn;
    fund += paidIn;
    fund += Math.round(fund * rate); // interest credited monthly, to the kobo
    months.push({ contributedMinor: contributed, fundMinor: fund });
  }

  if (input.months === 0) {
    // No time to grow: the fund is whatever is paid on day one.
    fund = input.lumpSumMinor;
    contributed = input.lumpSumMinor;
  }

  return { fundMinor: fund, contributedMinor: contributed, months };
}

export interface AnnuityFactorInput {
  /** Exact age in years when income starts. */
  age: number;
  guaranteedRateBps: number;
  incomeEscalationBps: number;
  mortality: MortalityBasis;
}

/**
 * ä⁽¹²⁾ in monthly units: Σₖ vᵏᐟ¹² · ₖ/₁₂pₓ · (1+g)^⌊k/12⌋, the expected present value of
 * 1 kobo paid at the start of every month the annuitant is alive, rising by g each year.
 */
export function annuityFactor(input: AnnuityFactorInput): number {
  const v = 1 / (1 + input.guaranteedRateBps / 10_000);
  const g = 1 + input.incomeEscalationBps / 10_000;
  const payments = Math.ceil((input.mortality.limitingAge - input.age) * 12);
  let factor = 0;
  for (let k = 0; k < payments; k++) {
    const t = k / 12;
    const p = survivalProbability(input.mortality, input.age, t);
    if (p === 0) break;
    factor += v ** t * p * g ** Math.floor(t);
  }
  return factor;
}

/** The level (first-year) monthly income a fund buys, rounded down to the kobo. */
export function monthlyIncomeFor(fundMinor: Kobo, factor: number): Kobo {
  return factor > 0 ? Math.floor(fundMinor / factor) : 0;
}

// ───────────────────────────── Validation ─────────────────────────────

function validate(input: QuoteInput): QuoteIssue[] {
  const issues: QuoteIssue[] = [];
  const add = (code: QuoteIssueCode, field: keyof QuoteInput, message: string) => issues.push({ code, field, message });

  const datesValid = (["valuationDate", "dateOfBirth", "payoutStartDate"] as const).every((field) => {
    if (isValidIsoDate(input[field])) return true;
    add("INVALID_DATE", field, "Enter a valid date.");
    return false;
  });

  // Amounts
  const lumpValid = isMinorUnits(input.lumpSumMinor);
  const monthlyValid = isMinorUnits(input.monthlyContributionMinor);
  if (!lumpValid) add("INVALID_AMOUNT", "lumpSumMinor", "Enter a valid amount.");
  if (!monthlyValid) add("INVALID_AMOUNT", "monthlyContributionMinor", "Enter a valid amount.");
  if (lumpValid && monthlyValid) {
    if (input.lumpSumMinor === 0 && input.monthlyContributionMinor === 0) {
      add("NO_CONTRIBUTION", "lumpSumMinor", "Enter a lump sum, a monthly contribution, or both.");
    }
    if (
      input.lumpSumMinor !== 0 &&
      (input.lumpSumMinor < PRODUCT.minLumpSumMinor || input.lumpSumMinor > PRODUCT.maxLumpSumMinor)
    ) {
      add("LUMP_SUM_OUT_OF_RANGE", "lumpSumMinor", "The lump sum must be between ₦100,000 and ₦1,000,000,000.");
    }
    if (
      input.monthlyContributionMinor !== 0 &&
      (input.monthlyContributionMinor < PRODUCT.minMonthlyContributionMinor ||
        input.monthlyContributionMinor > PRODUCT.maxMonthlyContributionMinor)
    ) {
      add(
        "MONTHLY_CONTRIBUTION_OUT_OF_RANGE",
        "monthlyContributionMinor",
        "The monthly contribution must be between ₦5,000 and ₦10,000,000.",
      );
    }
  }

  if (datesValid) {
    const { valuationDate, dateOfBirth, payoutStartDate } = input;

    const entryAge = wholeYearsBetween(dateOfBirth, valuationDate);
    if (entryAge < PRODUCT.minEntryAge || entryAge > PRODUCT.maxEntryAge) {
      add("ENTRY_AGE_OUT_OF_RANGE", "dateOfBirth", "You must be aged 18 to 75 to buy this plan.");
    }

    // The payout age is only meaningful once the payout start date itself is acceptable.
    if (compareDates(payoutStartDate, valuationDate) <= 0) {
      add("PAYOUT_START_IN_PAST", "payoutStartDate", "Choose a payout start date in the future.");
    } else if (!isFirstOfMonth(payoutStartDate)) {
      add("PAYOUT_START_NOT_MONTH_START", "payoutStartDate", "Income starts on the first day of a month.");
    } else if (monthsBetween(valuationDate, payoutStartDate) < PRODUCT.minDeferralMonths) {
      add("DEFERRAL_TOO_SHORT", "payoutStartDate", "Income can start no sooner than 12 months from today.");
    } else {
      const payoutAge = monthsBetween(dateOfBirth, payoutStartDate) / 12;
      if (payoutAge < PRODUCT.minPayoutAge || payoutAge > PRODUCT.maxPayoutAge) {
        add("PAYOUT_AGE_OUT_OF_RANGE", "payoutStartDate", "Income must start between ages 50 and 85.");
      }
    }
  }

  const escalation = input.incomeEscalationBps ?? 0;
  if (!(PRODUCT.escalationOptionsBps as readonly number[]).includes(escalation)) {
    add("ESCALATION_NOT_ALLOWED", "incomeEscalationBps", "Choose one of the offered yearly increases.");
  }

  return issues;
}

// ───────────────────────────── The quote ─────────────────────────────

export function priceQuote(input: QuoteInput, basis: PricingBasis): QuoteOutcome {
  const issues = validate(input);
  if (issues.length > 0) return { ok: false, issues };

  const incomeEscalationBps = input.incomeEscalationBps ?? 0;
  const accumulationMonths = monthsBetween(input.valuationDate, input.payoutStartDate);
  const accumulation = projectAccumulation({
    lumpSumMinor: input.lumpSumMinor,
    monthlyContributionMinor: input.monthlyContributionMinor,
    months: accumulationMonths,
    guaranteedRateBps: basis.guaranteedRateBps,
  });

  const ageAtPayoutStart = monthsBetween(input.dateOfBirth, input.payoutStartDate) / 12;
  const factor = annuityFactor({
    age: ageAtPayoutStart,
    guaranteedRateBps: basis.guaranteedRateBps,
    incomeEscalationBps,
    mortality: basis.mortality,
  });

  const projection: ProjectionPoint[] = [{ date: input.valuationDate, contributedMinor: 0, fundMinor: 0 }];
  accumulation.months.forEach((point, index) => {
    const month = index + 1;
    if (month % 12 === 0 || month === accumulationMonths) {
      projection.push({ date: addMonths(input.valuationDate, month), ...point });
    }
  });

  return {
    ok: true,
    quote: {
      accumulationMonths,
      totalContributionsMinor: accumulation.contributedMinor,
      projectedFundMinor: accumulation.fundMinor,
      projectedMonthlyIncomeMinor: monthlyIncomeFor(accumulation.fundMinor, factor),
      ageAtPayoutStart,
      annuityFactor: factor,
      guaranteedRateBps: basis.guaranteedRateBps,
      incomeEscalationBps,
      mortalityTable: basis.mortality.name,
      projection,
    },
  };
}
