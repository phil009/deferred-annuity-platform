import { describe, expect, it } from "vitest";
import { checkToOpen, graceAfterRejection } from "./schedule";

const base = { firstPaymentDate: "2027-01-01", lastCheckDueDate: null, lastSatisfiedOn: null };

describe("checkToOpen", () => {
  it("opens the first check 30 days before it is due, six months after income starts", () => {
    expect(checkToOpen({ ...base, today: "2027-05-31" })).toBeNull();
    expect(checkToOpen({ ...base, today: "2027-06-01" })).toEqual({
      dueDate: "2027-07-01",
      graceEndsOn: "2027-07-31",
    });
  });

  it("does not open the same check twice", () => {
    expect(checkToOpen({ ...base, today: "2027-06-20", lastCheckDueDate: "2027-07-01" })).toBeNull();
  });

  it("opens the next one six months later", () => {
    const after = { ...base, lastCheckDueDate: "2027-07-01", lastSatisfiedOn: "2027-06-10" };
    expect(checkToOpen({ ...after, today: "2027-12-01" })).toBeNull();
    expect(checkToOpen({ ...after, today: "2027-12-02" })?.dueDate).toBe("2028-01-01");
  });

  it("opens only the latest check if several were skipped: one proof today covers them all", () => {
    expect(checkToOpen({ ...base, today: "2028-08-10" })?.dueDate).toBe("2028-07-01");
  });

  it("gives a full grace period when a check opens late, so nobody is suspended without notice", () => {
    expect(checkToOpen({ ...base, today: "2027-09-15" })).toEqual({
      dueDate: "2027-07-01",
      graceEndsOn: "2027-10-15",
    });
  });

  it("does not ask again when recent evidence already covers the check", () => {
    // Suspended over the July 2027 check, resumed in December with evidence from 10 December.
    const resumed = { ...base, lastCheckDueDate: "2027-07-01", lastSatisfiedOn: "2027-12-10" };
    expect(checkToOpen({ ...resumed, today: "2027-12-20" })).toBeNull(); // January 2028 is covered
    expect(checkToOpen({ ...resumed, today: "2028-06-01" })?.dueDate).toBe("2028-07-01");
  });
});

describe("grace period", () => {
  it("leaves at least 14 days to send new evidence after a rejection, and never shortens the period", () => {
    expect(graceAfterRejection("2027-07-31", "2027-07-30")).toBe("2027-08-13");
    expect(graceAfterRejection("2027-07-31", "2027-06-15")).toBe("2027-07-31");
  });
});
