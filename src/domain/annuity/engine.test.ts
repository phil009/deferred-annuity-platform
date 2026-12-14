import { describe, expect, it } from "vitest";
import {
  annuityFactor,
  monthlyIncomeFor,
  monthlyRateFromAnnualBps,
  priceQuote,
  projectAccumulation,
  type PricingBasis,
  type QuoteInput,
} from "./engine";
import { ILLUSTRATIVE_MAKEHAM, type MortalityBasis } from "./mortality";

const NAIRA = 100; // kobo

const basis: PricingBasis = { guaranteedRateBps: 800, mortality: ILLUSTRATIVE_MAKEHAM };

/** A 45-year-old saving ₦5m now plus ₦50k a month, retiring at 65. */
const baseInput: QuoteInput = {
  valuationDate: "2026-12-13",
  dateOfBirth: "1981-06-01",
  lumpSumMinor: 5_000_000 * NAIRA,
  monthlyContributionMinor: 50_000 * NAIRA,
  payoutStartDate: "2046-06-01",
  incomeEscalationBps: 0,
};

function priced(overrides: Partial<QuoteInput> = {}, b: PricingBasis = basis) {
  const outcome = priceQuote({ ...baseInput, ...overrides }, b);
  if (!outcome.ok) throw new Error(`expected a quote, got ${JSON.stringify(outcome.issues)}`);
  return outcome.quote;
}

function issueCodes(overrides: Partial<QuoteInput>) {
  const outcome = priceQuote({ ...baseInput, ...overrides }, basis);
  return outcome.ok ? [] : outcome.issues.map((i) => i.code);
}

describe("monthlyRateFromAnnualBps", () => {
  it("is the monthly rate that compounds to the annual guaranteed rate", () => {
    const i = monthlyRateFromAnnualBps(800);
    expect((1 + i) ** 12).toBeCloseTo(1.08, 12);
  });

  it("is zero for a zero rate", () => expect(monthlyRateFromAnnualBps(0)).toBe(0));
});

describe("projectAccumulation", () => {
  it("grows a lump sum by exactly the annual rate over 12 months (to the kobo)", () => {
    const r = projectAccumulation({
      lumpSumMinor: 1_000_000 * NAIRA,
      monthlyContributionMinor: 0,
      months: 12,
      guaranteedRateBps: 800,
    });
    expect(Math.abs(r.fundMinor - 1_080_000 * NAIRA)).toBeLessThanOrEqual(12);
    expect(r.contributedMinor).toBe(1_000_000 * NAIRA);
  });

  it("adds nothing at a 0% rate", () => {
    const r = projectAccumulation({
      lumpSumMinor: 300 * NAIRA,
      monthlyContributionMinor: 10 * NAIRA,
      months: 24,
      guaranteedRateBps: 0,
    });
    expect(r.fundMinor).toBe(300 * NAIRA + 24 * 10 * NAIRA);
    expect(r.contributedMinor).toBe(r.fundMinor);
  });

  it("matches the closed-form value of monthly contributions paid in advance", () => {
    const c = 50_000 * NAIRA;
    const n = 120;
    const i = monthlyRateFromAnnualBps(800);
    const closedForm = c * (((1 + i) ** n - 1) / i) * (1 + i);
    const r = projectAccumulation({ lumpSumMinor: 0, monthlyContributionMinor: c, months: n, guaranteedRateBps: 800 });
    // Interest is credited and rounded to the kobo each month, so allow at most a kobo per month of drift.
    expect(Math.abs(r.fundMinor - closedForm)).toBeLessThanOrEqual(n);
    expect(r.contributedMinor).toBe(n * c);
  });

  it("returns the fund at the end of every month, in whole kobo", () => {
    const r = projectAccumulation({
      lumpSumMinor: 1_000 * NAIRA,
      monthlyContributionMinor: 100 * NAIRA,
      months: 6,
      guaranteedRateBps: 800,
    });
    expect(r.months).toHaveLength(6);
    expect(r.months.at(-1)?.fundMinor).toBe(r.fundMinor);
    for (const m of r.months) expect(Number.isInteger(m.fundMinor)).toBe(true);
    expect(r.months.map((m) => m.contributedMinor)).toEqual([1100, 1200, 1300, 1400, 1500, 1600].map((x) => x * NAIRA));
  });

  it("returns the contributions unchanged for zero months", () => {
    const r = projectAccumulation({
      lumpSumMinor: 500,
      monthlyContributionMinor: 100,
      months: 0,
      guaranteedRateBps: 800,
    });
    expect(r.fundMinor).toBe(500);
    expect(r.months).toEqual([]);
  });
});

describe("annuityFactor (monthly life annuity paid in advance)", () => {
  it("equals the annuity-certain to the limiting age when nobody dies", () => {
    const immortal: MortalityBasis = { ...ILLUSTRATIVE_MAKEHAM, a: 0, b: 0 };
    const v = 1 / 1.05;
    const n = (120 - 65) * 12;
    const expected = (1 - v ** (n / 12)) / (1 - v ** (1 / 12));
    expect(annuityFactor({ age: 65, guaranteedRateBps: 500, incomeEscalationBps: 0, mortality: immortal })).toBeCloseTo(
      expected,
      9,
    );
  });

  it("matches the textbook value at 65 and 5%: ä(12)_65 ≈ 13.09 years of income", () => {
    // SUSM ä_65 = 13.5498 at 5%; Woolhouse's formula converts it to monthly payments (≈ 13.087).
    const factor = annuityFactor({
      age: 65,
      guaranteedRateBps: 500,
      incomeEscalationBps: 0,
      mortality: ILLUSTRATIVE_MAKEHAM,
    });
    expect(factor / 12).toBeCloseTo(13.09, 1);
    expect(Math.abs(factor / 12 - 13.087)).toBeLessThan(0.02);
  });

  it("falls with age and with interest", () => {
    const f = (age: number, bps: number) =>
      annuityFactor({ age, guaranteedRateBps: bps, incomeEscalationBps: 0, mortality: ILLUSTRATIVE_MAKEHAM });
    expect(f(60, 800)).toBeGreaterThan(f(70, 800));
    expect(f(65, 500)).toBeGreaterThan(f(65, 800));
  });

  it("rises when income escalates each year", () => {
    const f = (g: number) =>
      annuityFactor({ age: 65, guaranteedRateBps: 800, incomeEscalationBps: g, mortality: ILLUSTRATIVE_MAKEHAM });
    expect(f(300)).toBeGreaterThan(f(0));
  });
});

describe("monthlyIncomeFor", () => {
  it("rounds down to the kobo, so the fund always covers the promised income", () => {
    expect(monthlyIncomeFor(1_000_000, 157.3)).toBe(6357); // 6357.29…
    expect(monthlyIncomeFor(0, 157.3)).toBe(0);
  });
});

describe("priceQuote", () => {
  it("prices a typical plan with whole-kobo outputs that hang together", () => {
    const q = priced();
    expect(q.accumulationMonths).toBe(233); // 2026-12-13 → 2046-06-01
    expect(q.totalContributionsMinor).toBe(5_000_000 * NAIRA + 233 * 50_000 * NAIRA);
    expect(q.projectedFundMinor).toBeGreaterThan(q.totalContributionsMinor);
    expect(Number.isInteger(q.projectedFundMinor)).toBe(true);
    expect(Number.isInteger(q.projectedMonthlyIncomeMinor)).toBe(true);
    // The income is the most the fund can buy: rounding down never costs more than one kobo a month.
    expect(q.projectedMonthlyIncomeMinor * q.annuityFactor).toBeLessThanOrEqual(q.projectedFundMinor);
    expect((q.projectedMonthlyIncomeMinor + 1) * q.annuityFactor).toBeGreaterThan(q.projectedFundMinor);
    expect(q.ageAtPayoutStart).toBe(65);
    expect(q.guaranteedRateBps).toBe(800);
    expect(q.mortalityTable).toBe(ILLUSTRATIVE_MAKEHAM.name);
  });

  it("pins the figures for the reference plan (regression guard)", () => {
    const q = priced();
    expect({ fund: q.projectedFundMinor, income: q.projectedMonthlyIncomeMinor }).toMatchInlineSnapshot(`
      {
        "fund": 4931430132,
        "income": 40501042,
      }
    `);
  });

  it("gives a yearly projection for charts that ends at the projected fund", () => {
    const q = priced();
    expect(q.projection[0]).toEqual({ date: "2026-12-13", contributedMinor: 0, fundMinor: 0 });
    expect(q.projection.at(-1)).toEqual({
      date: "2046-05-13",
      contributedMinor: q.totalContributionsMinor,
      fundMinor: q.projectedFundMinor,
    });
    // One point a year plus the start and the end.
    expect(q.projection).toHaveLength(1 + 19 + 1);
  });

  it("works with a lump sum only", () => {
    const q = priced({ monthlyContributionMinor: 0 });
    expect(q.totalContributionsMinor).toBe(5_000_000 * NAIRA);
    expect(q.projectedMonthlyIncomeMinor).toBeGreaterThan(0);
  });

  it("works with monthly contributions only", () => {
    const q = priced({ lumpSumMinor: 0 });
    expect(q.totalContributionsMinor).toBe(233 * 50_000 * NAIRA);
    expect(q.projectedMonthlyIncomeMinor).toBeGreaterThan(0);
  });

  it("pays more each month to someone who starts their income later", () => {
    // Same savings, same fund: the older annuitant is expected to receive fewer payments.
    const flat = { monthlyContributionMinor: 0 };
    const zeroRate: PricingBasis = { ...basis, guaranteedRateBps: 0 };
    const at65 = priced({ ...flat, payoutStartDate: "2046-06-01" }, zeroRate);
    const at70 = priced({ ...flat, payoutStartDate: "2051-06-01" }, zeroRate);
    expect(at65.projectedFundMinor).toBe(at70.projectedFundMinor);
    expect(at70.projectedMonthlyIncomeMinor).toBeGreaterThan(at65.projectedMonthlyIncomeMinor);
  });

  it("starts a rising income lower than a level one", () => {
    const level = priced({ incomeEscalationBps: 0 });
    const rising = priced({ incomeEscalationBps: 300 });
    expect(rising.projectedFundMinor).toBe(level.projectedFundMinor);
    expect(rising.projectedMonthlyIncomeMinor).toBeLessThan(level.projectedMonthlyIncomeMinor);
    expect(rising.incomeEscalationBps).toBe(300);
  });

  it("is deterministic", () => {
    expect(priced()).toEqual(priced());
  });

  describe("edge cases and product rules", () => {
    it("rejects a plan with no contributions at all", () => {
      expect(issueCodes({ lumpSumMinor: 0, monthlyContributionMinor: 0 })).toEqual(["NO_CONTRIBUTION"]);
    });

    it("rejects a payout start date in the past", () => {
      expect(issueCodes({ payoutStartDate: "2020-01-01" })).toEqual(["PAYOUT_START_IN_PAST"]);
    });

    it("rejects a payout start date of today", () => {
      expect(issueCodes({ valuationDate: "2027-01-01", payoutStartDate: "2027-01-01" })).toEqual([
        "PAYOUT_START_IN_PAST",
      ]);
    });

    it("requires at least 12 months of saving before income starts", () => {
      expect(issueCodes({ dateOfBirth: "1960-01-01", payoutStartDate: "2027-11-01" })).toEqual(["DEFERRAL_TOO_SHORT"]);
      expect(issueCodes({ dateOfBirth: "1960-01-01", payoutStartDate: "2028-01-01" })).toEqual([]);
    });

    it("requires income to start on the first of a month", () => {
      expect(issueCodes({ payoutStartDate: "2046-06-15" })).toEqual(["PAYOUT_START_NOT_MONTH_START"]);
    });

    it("enforces entry age 18–75", () => {
      expect(issueCodes({ dateOfBirth: "2010-01-01", payoutStartDate: "2062-01-01" })).toEqual([
        "ENTRY_AGE_OUT_OF_RANGE",
      ]);
      expect(issueCodes({ dateOfBirth: "1950-01-01", payoutStartDate: "2034-01-01" })).toContain(
        "ENTRY_AGE_OUT_OF_RANGE",
      );
    });

    it("enforces a payout age of 50–85", () => {
      expect(issueCodes({ payoutStartDate: "2030-01-01" })).toEqual(["PAYOUT_AGE_OUT_OF_RANGE"]);
      expect(issueCodes({ payoutStartDate: "2068-01-01" })).toEqual(["PAYOUT_AGE_OUT_OF_RANGE"]);
    });

    it("enforces minimum and maximum amounts", () => {
      expect(issueCodes({ lumpSumMinor: 99_999 * NAIRA })).toEqual(["LUMP_SUM_OUT_OF_RANGE"]);
      expect(issueCodes({ lumpSumMinor: 1_000_000_001 * NAIRA })).toEqual(["LUMP_SUM_OUT_OF_RANGE"]);
      expect(issueCodes({ monthlyContributionMinor: 4_999 * NAIRA })).toEqual(["MONTHLY_CONTRIBUTION_OUT_OF_RANGE"]);
    });

    it("rejects amounts that are not whole, non-negative kobo", () => {
      expect(issueCodes({ lumpSumMinor: -100 })).toEqual(["INVALID_AMOUNT"]);
      expect(issueCodes({ monthlyContributionMinor: 10.5 })).toEqual(["INVALID_AMOUNT"]);
    });

    it("rejects malformed dates", () => {
      expect(issueCodes({ dateOfBirth: "1981-02-30" })).toEqual(["INVALID_DATE"]);
      expect(issueCodes({ payoutStartDate: "June 2046" })).toEqual(["INVALID_DATE"]);
    });

    it("only allows the offered escalation rates", () => {
      expect(issueCodes({ incomeEscalationBps: 250 })).toEqual(["ESCALATION_NOT_ALLOWED"]);
    });

    it("reports every problem at once, each tied to its field", () => {
      const outcome = priceQuote(
        { ...baseInput, lumpSumMinor: 0, monthlyContributionMinor: 0, payoutStartDate: "2046-06-15" },
        basis,
      );
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) {
        expect(outcome.issues.map((i) => [i.code, i.field])).toEqual([
          ["NO_CONTRIBUTION", "lumpSumMinor"],
          ["PAYOUT_START_NOT_MONTH_START", "payoutStartDate"],
        ]);
      }
    });
  });
});
