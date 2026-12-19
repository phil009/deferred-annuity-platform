import { describe, expect, it } from "vitest";
import { settlementAtDeath, type SettlementInput } from "./settlement";

const INCOME = { firstPaymentDate: "2028-01-01", monthlyAmountMinor: 100_000_00, incomeEscalationBps: 0 };

const paidMonth = (month: number) => ({
  periodStart: `2028-0${month}-01`,
  amountMinor: 100_000_00,
  status: "PAID" as const,
});

const input = (overrides: Partial<SettlementInput>): SettlementInput => ({
  dateOfDeath: "2028-04-15",
  payoutStartDate: "2028-01-01",
  guaranteedRateBps: 800,
  payments: [{ paidOn: "2026-01-01", amountMinor: 10_000_000_00 }],
  income: INCOME,
  payouts: [],
  ...overrides,
});

describe("death while saving", () => {
  it("values the fund on the date of death, not the day it was reported", () => {
    const s = settlementAtDeath(input({ dateOfDeath: "2027-01-01", income: null }));
    expect(s.phase).toBe("SAVING");
    // One year at 8% guaranteed.
    expect(s.fundValueMinor).toBeCloseTo(10_800_000_00, -2);
    expect(s).toMatchObject({ incomeOwedMinor: 0, incomeOverpaidMinor: 0, contributionsAfterDeathMinor: 0 });
  });

  it("keeps contributions collected after the death out of the fund, to be refunded", () => {
    const s = settlementAtDeath(
      input({
        dateOfDeath: "2026-01-20",
        income: null,
        payments: [
          { paidOn: "2026-01-01", amountMinor: 50_000_00 },
          { paidOn: "2026-01-20", amountMinor: 50_000_00 }, // the day itself still counts
          { paidOn: "2026-02-01", amountMinor: 50_000_00 },
        ],
      }),
    );
    expect(s.contributionsMinor).toBe(100_000_00);
    expect(s.fundValueMinor).toBe(100_000_00);
    expect(s.contributionsAfterDeathMinor).toBe(50_000_00);
  });

  it("goes by the date of death even if income has been paid since", () => {
    const s = settlementAtDeath(input({ dateOfDeath: "2027-12-31", payouts: [paidMonth(1), paidMonth(2)] }));
    expect(s.phase).toBe("SAVING");
    expect(s.fundValueMinor).toBeGreaterThan(10_000_000_00);
    expect(s.incomeOwedMinor).toBe(0);
    expect(s.incomeOverpaidMinor).toBe(200_000_00);
  });
});

describe("death while receiving income", () => {
  it("has no fund left: it bought the income", () => {
    const s = settlementAtDeath(input({ dateOfDeath: "2028-01-01" }));
    expect(s.phase).toBe("INCOME");
    expect(s.fundValueMinor).toBeNull();
  });

  it("owes the months the customer lived to see but was not paid for", () => {
    // Died 15 April, paid January and February: March and April were held.
    const s = settlementAtDeath(input({ payouts: [paidMonth(1), paidMonth(2)] }));
    expect(s.incomeOwedMinor).toBe(200_000_00);
    expect(s.incomeOverpaidMinor).toBe(0);
  });

  it("owes a month that fell due on the day of death, and nothing for the next", () => {
    const paid = [1, 2, 3].map(paidMonth);
    expect(settlementAtDeath(input({ dateOfDeath: "2028-04-01", payouts: paid })).incomeOwedMinor).toBe(100_000_00);
    expect(settlementAtDeath(input({ dateOfDeath: "2028-03-31", payouts: paid })).incomeOwedMinor).toBe(0);
  });

  it("reports months paid after the death as overpaid, without netting them off what is owed", () => {
    // April is missing (it kept failing), May and June went out before anyone told us.
    const s = settlementAtDeath(input({ payouts: [1, 2, 3, 5, 6].map(paidMonth) }));
    expect(s.incomeOwedMinor).toBe(100_000_00);
    expect(s.incomeOverpaidMinor).toBe(200_000_00);
    expect(s.incomePaidMinor).toBe(500_000_00);
  });

  it("does not call a transfer owed while its outcome is still unknown", () => {
    const s = settlementAtDeath(
      input({ payouts: [...[1, 2, 3].map(paidMonth), { ...paidMonth(4), status: "PROCESSING" }] }),
    );
    expect(s.incomeOwedMinor).toBe(0);
    expect(s.incomePaidMinor).toBe(300_000_00);
  });
});
