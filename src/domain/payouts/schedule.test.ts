import { describe, expect, it } from "vitest";
import { incomeForPayment, payoutKey, payoutsDue } from "./schedule";

const level = { firstPaymentDate: "2027-01-01", monthlyAmountMinor: 100_000_00, incomeEscalationBps: 0 };

describe("payoutsDue", () => {
  it("is empty before income starts", () => {
    expect(payoutsDue(level, "2026-12-31")).toEqual([]);
  });

  it("pays the first month on the payout start date itself", () => {
    expect(payoutsDue(level, "2027-01-01")).toEqual([{ periodStart: "2027-01-01", amountMinor: 100_000_00 }]);
  });

  it("lists every month up to today, so missed runs and suspensions are caught up", () => {
    expect(payoutsDue(level, "2027-04-15").map((p) => p.periodStart)).toEqual([
      "2027-01-01",
      "2027-02-01",
      "2027-03-01",
      "2027-04-01",
    ]);
  });

  it("raises an escalating income after every twelve payments", () => {
    const rising = payoutsDue({ ...level, incomeEscalationBps: 300 }, "2029-01-01");
    expect(rising).toHaveLength(25);
    expect(rising[11].amountMinor).toBe(100_000_00);
    expect(rising[12]).toEqual({ periodStart: "2028-01-01", amountMinor: 103_000_00 });
    expect(rising[24].amountMinor).toBe(106_090_00);
  });
});

describe("incomeForPayment", () => {
  it("rounds down to the kobo", () => {
    expect(incomeForPayment(33_333, 300, 12)).toBe(34_332); // 34,332.99
  });
});

describe("payoutKey", () => {
  it("is the same for the same policy and month, and different otherwise", () => {
    expect(payoutKey("p1", "2027-01-01")).toBe("payout:p1:2027-01");
    expect(payoutKey("p1", "2027-02-01")).not.toBe(payoutKey("p1", "2027-01-01"));
    expect(payoutKey("p2", "2027-01-01")).not.toBe(payoutKey("p1", "2027-01-01"));
  });
});
