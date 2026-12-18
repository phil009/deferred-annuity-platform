import { describe, expect, it } from "vitest";
import { REMINDER_LEAD_DAYS, isReminderDue, monthlyDueDates, totalMonthlyContributions } from "./schedule";

const policy = { activatedOn: "2026-12-13", contributionDay: 5, payoutStartDate: "2028-01-01" };

describe("monthlyDueDates", () => {
  it("falls on the collection day of each month after activation", () => {
    expect(monthlyDueDates(policy, { until: "2027-03-31" })).toEqual(["2027-01-05", "2027-02-05", "2027-03-05"]);
  });

  it("stops in step with the quote: one monthly contribution per whole month of saving", () => {
    // 2026-12-13 → 2028-01-01 is 12 whole months. The first was paid at activation, so 11 more fall due.
    const dates = monthlyDueDates(policy, { until: "2099-12-31" });
    expect(dates).toHaveLength(11);
    expect(dates.at(-1)).toBe("2027-11-05");
    expect(totalMonthlyContributions(policy)).toBe(12);
  });

  it("only returns dates after `after`, for catching up from the last scheduled one", () => {
    expect(monthlyDueDates(policy, { after: "2027-02-05", until: "2027-04-30" })).toEqual(["2027-03-05", "2027-04-05"]);
  });

  it("returns nothing before the first due date", () => {
    expect(monthlyDueDates(policy, { until: "2027-01-04" })).toEqual([]);
  });

  it("keeps a late collection day valid in short months", () => {
    const late = { activatedOn: "2027-01-10", contributionDay: 28, payoutStartDate: "2030-01-01" };
    expect(monthlyDueDates(late, { until: "2027-03-31" })).toEqual(["2027-02-28", "2027-03-28"]);
  });
});

describe("isReminderDue", () => {
  it(`is due from ${REMINDER_LEAD_DAYS} days before the due date up to the day itself`, () => {
    expect(isReminderDue("2027-01-05", "2027-01-01")).toBe(false);
    expect(isReminderDue("2027-01-05", "2027-01-02")).toBe(true);
    expect(isReminderDue("2027-01-05", "2027-01-05")).toBe(true);
    expect(isReminderDue("2027-01-05", "2027-01-06")).toBe(false);
  });
});
