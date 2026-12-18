import { describe, expect, it } from "vitest";
import {
  addDays,
  daysBetween,
  withDay,
  addMonths,
  compareDates,
  firstOfNextMonth,
  isFirstOfMonth,
  isValidIsoDate,
  monthsBetween,
  todayInLagos,
  wholeYearsBetween,
} from "./calendar";

describe("isValidIsoDate", () => {
  it.each(["2026-12-13", "2028-02-29", "1950-01-01"])("accepts %s", (d) => expect(isValidIsoDate(d)).toBe(true));
  it.each(["2027-02-29", "2026-13-01", "2026-1-1", "13/12/2026", "", "2026-12-13T00:00:00Z"])("rejects %j", (d) =>
    expect(isValidIsoDate(d)).toBe(false),
  );
});

describe("monthsBetween (whole months, rounded down)", () => {
  it.each([
    ["2026-12-01", "2027-12-01", 12],
    ["2026-12-13", "2027-12-01", 11],
    ["2026-12-13", "2027-12-13", 12],
    ["2026-01-31", "2026-02-28", 0],
    ["2026-12-13", "2026-12-13", 0],
    ["2027-01-01", "2026-12-01", -1],
  ])("%s → %s is %i", (from, to, expected) => {
    expect(monthsBetween(from, to)).toBe(expected);
  });
});

describe("addMonths", () => {
  it("adds calendar months", () => expect(addMonths("2026-12-13", 3)).toBe("2027-03-13"));
  it("clamps to the end of shorter months", () => expect(addMonths("2027-01-31", 1)).toBe("2027-02-28"));
  it("handles leap years", () => expect(addMonths("2028-01-31", 1)).toBe("2028-02-29"));
  it("goes backwards", () => expect(addMonths("2027-01-15", -2)).toBe("2026-11-15"));
});

describe("wholeYearsBetween (age)", () => {
  it("counts a birthday on the day itself", () => expect(wholeYearsBetween("1970-12-13", "2026-12-13")).toBe(56));
  it("does not count a birthday tomorrow", () => expect(wholeYearsBetween("1970-12-14", "2026-12-13")).toBe(55));
});

describe("small helpers", () => {
  it("isFirstOfMonth", () => {
    expect(isFirstOfMonth("2030-01-01")).toBe(true);
    expect(isFirstOfMonth("2030-01-02")).toBe(false);
  });
  it("firstOfNextMonth", () => {
    expect(firstOfNextMonth("2026-12-13")).toBe("2027-01-01");
    expect(firstOfNextMonth("2026-12-01")).toBe("2027-01-01");
  });
  it("compareDates", () => {
    expect(compareDates("2026-01-01", "2026-01-02")).toBeLessThan(0);
    expect(compareDates("2026-01-02", "2026-01-02")).toBe(0);
  });
});

describe("todayInLagos", () => {
  it("uses West Africa Time (UTC+1), so 23:30 UTC is already tomorrow", () => {
    expect(todayInLagos(new Date("2026-12-13T23:30:00Z"))).toBe("2026-12-14");
    expect(todayInLagos(new Date("2026-12-13T22:59:59Z"))).toBe("2026-12-13");
  });
});

describe("addDays and daysBetween", () => {
  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-01-02", -3)).toBe("2026-12-30");
  });
  it("counts days between dates", () => {
    expect(daysBetween("2026-12-13", "2026-12-16")).toBe(3);
    expect(daysBetween("2026-12-16", "2026-12-13")).toBe(-3);
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
  });
});

describe("withDay", () => {
  it("sets the day of the month", () => expect(withDay("2027-02-14", 5)).toBe("2027-02-05"));
});
