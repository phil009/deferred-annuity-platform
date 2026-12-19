import { describe, expect, it } from "vitest";
import { priceQuote } from "./engine";
import { ILLUSTRATIVE_MAKEHAM } from "./mortality";
import {
  fundValue,
  incomeAtPayoutStart,
  payoutSchedulePreview,
  policyOutlook,
  projectForward,
  type PolicyTerms,
} from "./outlook";

const NAIRA = 100;

const terms: PolicyTerms = {
  activatedOn: "2026-12-13",
  lumpSumMinor: 5_000_000 * NAIRA,
  monthlyContributionMinor: 50_000 * NAIRA,
  contributionDay: 13,
  guaranteedRateBps: 800,
  incomeEscalationBps: 0,
  payoutStartDate: "2046-06-01",
  dateOfBirth: "1981-06-01",
};

/** What a customer has paid by `today` if every contribution was collected on its due date. */
function paidOnSchedule(until: string) {
  const payments = [{ paidOn: terms.activatedOn, amountMinor: terms.lumpSumMinor + terms.monthlyContributionMinor }];
  for (let k = 1; ; k++) {
    const d = new Date(Date.UTC(2026, 11 + k, 13)).toISOString().slice(0, 10);
    if (d > until) break;
    payments.push({ paidOn: d, amountMinor: terms.monthlyContributionMinor });
  }
  return payments;
}

describe("fundValue", () => {
  it("is what was paid, on the day it was paid", () => {
    expect(fundValue([{ paidOn: "2026-12-13", amountMinor: 1_000 * NAIRA }], 800, "2026-12-13")).toBe(1_000 * NAIRA);
  });

  it("grows each payment by the guaranteed rate for every whole month since it was paid", () => {
    const value = fundValue([{ paidOn: "2026-12-13", amountMinor: 1_000_000 * NAIRA }], 800, "2027-12-13");
    expect(Math.abs(value - 1_080_000 * NAIRA)).toBeLessThanOrEqual(1);
  });

  it("ignores payments after the valuation date and part-months", () => {
    const payments = [
      { paidOn: "2026-12-13", amountMinor: 1_000 * NAIRA },
      { paidOn: "2027-02-01", amountMinor: 500 * NAIRA },
    ];
    expect(fundValue(payments, 800, "2027-01-12")).toBe(1_000 * NAIRA);
  });

  it("is zero with no payments", () => expect(fundValue([], 800, "2027-01-01")).toBe(0));
});

describe("projectForward", () => {
  it("reproduces the quote exactly when started on the activation day", () => {
    const quote = priceQuote(
      { ...terms, valuationDate: terms.activatedOn },
      { guaranteedRateBps: 800, mortality: ILLUSTRATIVE_MAKEHAM },
    );
    if (!quote.ok) throw new Error("quote failed");
    const projected = projectForward({
      openingFundMinor: terms.lumpSumMinor + terms.monthlyContributionMinor,
      monthlyContributionMinor: terms.monthlyContributionMinor,
      months: quote.quote.accumulationMonths,
      contributionsRemaining: quote.quote.accumulationMonths - 1,
      guaranteedRateBps: 800,
    });
    expect(projected.fundMinor).toBe(quote.quote.projectedFundMinor);
  });

  it("only grows the opening fund when no contributions remain", () => {
    const projected = projectForward({
      openingFundMinor: 1_000_000 * NAIRA,
      monthlyContributionMinor: 50_000 * NAIRA,
      months: 12,
      contributionsRemaining: 0,
      guaranteedRateBps: 800,
    });
    expect(Math.abs(projected.fundMinor - 1_080_000 * NAIRA)).toBeLessThanOrEqual(12);
  });
});

describe("policyOutlook", () => {
  it("matches the original quote on the activation day", () => {
    const outlook = policyOutlook(terms, paidOnSchedule(terms.activatedOn), terms.activatedOn, ILLUSTRATIVE_MAKEHAM);
    const quote = priceQuote(
      { ...terms, valuationDate: terms.activatedOn },
      { guaranteedRateBps: 800, mortality: ILLUSTRATIVE_MAKEHAM },
    );
    if (!quote.ok) throw new Error("quote failed");
    expect(outlook.paidInMinor).toBe(5_050_000 * NAIRA);
    expect(outlook.fundValueMinor).toBe(5_050_000 * NAIRA);
    expect(outlook.projectedFundMinor).toBe(quote.quote.projectedFundMinor);
    expect(outlook.projectedMonthlyIncomeMinor).toBe(quote.quote.projectedMonthlyIncomeMinor);
  });

  it("values the fund from what was actually paid, two years in", () => {
    const today = "2028-12-13";
    const payments = paidOnSchedule(today);
    const outlook = policyOutlook(terms, payments, today, ILLUSTRATIVE_MAKEHAM);
    expect(outlook.paidInMinor).toBe(5_000_000 * NAIRA + 25 * 50_000 * NAIRA);
    expect(outlook.fundValueMinor).toBeGreaterThan(outlook.paidInMinor);
    expect(outlook.fundValueMinor).toBe(fundValue(payments, 800, today));
  });

  it.each(["2028-12-13", "2028-12-20", "2029-01-05", "2029-01-12"])(
    "stays in line with the original quote when every contribution is paid on time (valued on %s)",
    (today) => {
      const quote = priceQuote(
        { ...terms, valuationDate: terms.activatedOn },
        { guaranteedRateBps: 800, mortality: ILLUSTRATIVE_MAKEHAM },
      );
      if (!quote.ok) throw new Error("quote failed");
      const outlook = policyOutlook(terms, paidOnSchedule(today), today, ILLUSTRATIVE_MAKEHAM);
      // Only per-payment rounding differs from the quote's month-by-month rounding: a few naira at most.
      expect(Math.abs(outlook.projectedFundMinor - quote.quote.projectedFundMinor)).toBeLessThanOrEqual(1_000);
    },
  );

  it("lowers the projected income when contributions are missed", () => {
    const today = "2028-12-13";
    const full = policyOutlook(terms, paidOnSchedule(today), today, ILLUSTRATIVE_MAKEHAM);
    const missedSix = policyOutlook(terms, paidOnSchedule(today).slice(0, -6), today, ILLUSTRATIVE_MAKEHAM);
    expect(missedSix.projectedMonthlyIncomeMinor).toBeLessThan(full.projectedMonthlyIncomeMinor);
  });

  it("charts monthly history up to today and a yearly projection to the payout start", () => {
    const today = "2028-12-20";
    const outlook = policyOutlook(terms, paidOnSchedule(today), today, ILLUSTRATIVE_MAKEHAM);
    expect(outlook.history[0]).toEqual({
      date: "2026-12-13",
      contributedMinor: 5_050_000 * NAIRA,
      fundMinor: 5_050_000 * NAIRA,
    });
    expect(outlook.history.at(-1)?.date).toBe(today);
    expect(outlook.history.at(-1)?.fundMinor).toBe(outlook.fundValueMinor);
    expect(outlook.projection[0]).toMatchObject({ date: today, fundMinor: outlook.fundValueMinor });
    expect(outlook.projection.at(-1)?.fundMinor).toBe(outlook.projectedFundMinor);
    for (let i = 1; i < outlook.history.length; i++) {
      expect(outlook.history[i].fundMinor).toBeGreaterThanOrEqual(outlook.history[i - 1].fundMinor);
    }
  });

  it("stops projecting once income has started", () => {
    const outlook = policyOutlook(terms, paidOnSchedule("2046-05-13"), "2046-07-01", ILLUSTRATIVE_MAKEHAM);
    expect(outlook.projection).toEqual([]);
    expect(outlook.projectedFundMinor).toBe(outlook.fundValueMinor);
  });
});

describe("payoutSchedulePreview", () => {
  it("lists monthly payments from the first payment date", () => {
    expect(payoutSchedulePreview("2046-06-01", 400_000 * NAIRA, 0, 3)).toEqual([
      { date: "2046-06-01", amountMinor: 400_000 * NAIRA },
      { date: "2046-07-01", amountMinor: 400_000 * NAIRA },
      { date: "2046-08-01", amountMinor: 400_000 * NAIRA },
    ]);
  });

  it("raises a rising income every 12 payments, rounding down to the kobo", () => {
    const schedule = payoutSchedulePreview("2046-06-01", 100_001, 300, 13);
    expect(schedule[11].amountMinor).toBe(100_001);
    expect(schedule[12]).toEqual({ date: "2047-06-01", amountMinor: 103_001 });
  });
});

describe("incomeAtPayoutStart", () => {
  const start = terms.payoutStartDate;

  it("fixes the income the dashboard was projecting the day before", () => {
    const payments = paidOnSchedule("2046-05-31");
    const before = policyOutlook(terms, payments, "2046-05-31", ILLUSTRATIVE_MAKEHAM);
    const fixed = incomeAtPayoutStart(terms, payments, ILLUSTRATIVE_MAKEHAM);
    expect(Math.abs(fixed.fundMinor - before.projectedFundMinor)).toBeLessThanOrEqual(10 * NAIRA);
    expect(Math.abs(fixed.monthlyIncomeMinor - before.projectedMonthlyIncomeMinor)).toBeLessThanOrEqual(NAIRA);
  });

  it("values the fund on the payout start date, even if the job runs days later", () => {
    const payments = paidOnSchedule("2046-05-31");
    expect(incomeAtPayoutStart(terms, payments, ILLUSTRATIVE_MAKEHAM).fundMinor).toBe(fundValue(payments, 800, start));
  });

  it("counts money received just after the start at face value: nothing paid in is lost", () => {
    const payments = paidOnSchedule("2046-05-31");
    const late = [...payments, { paidOn: "2046-06-03", amountMinor: 50_000 * NAIRA }];
    expect(incomeAtPayoutStart(terms, late, ILLUSTRATIVE_MAKEHAM).fundMinor).toBe(
      incomeAtPayoutStart(terms, payments, ILLUSTRATIVE_MAKEHAM).fundMinor + 50_000 * NAIRA,
    );
  });
});
