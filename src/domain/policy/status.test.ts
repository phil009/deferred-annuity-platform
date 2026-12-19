import { describe, expect, it } from "vitest";
import { POLICY_STATUSES, assertTransition, canTransition, isLive, nextStatuses, type PolicyStatus } from "./status";

describe("policy status machine", () => {
  it.each<[PolicyStatus, PolicyStatus]>([
    ["QUOTED", "PENDING_PAYMENT"],
    ["PENDING_PAYMENT", "ACTIVE_ACCUMULATING"],
    ["ACTIVE_ACCUMULATING", "PAYOUT_ACTIVE"],
    ["PAYOUT_ACTIVE", "PAYOUT_SUSPENDED"],
    ["PAYOUT_SUSPENDED", "PAYOUT_ACTIVE"],
    ["ACTIVE_ACCUMULATING", "TERMINATED"],
    ["PAYOUT_ACTIVE", "TERMINATED"],
    ["PAYOUT_SUSPENDED", "TERMINATED"],
  ])("allows %s → %s", (from, to) => {
    expect(canTransition(from, to)).toBe(true);
  });

  it.each<[PolicyStatus, PolicyStatus]>([
    ["QUOTED", "ACTIVE_ACCUMULATING"], // cannot skip payment
    ["PENDING_PAYMENT", "PAYOUT_ACTIVE"],
    ["ACTIVE_ACCUMULATING", "PENDING_PAYMENT"],
    ["ACTIVE_ACCUMULATING", "PAYOUT_SUSPENDED"],
    ["PAYOUT_ACTIVE", "ACTIVE_ACCUMULATING"],
    ["TERMINATED", "PAYOUT_ACTIVE"],
    ["QUOTED", "QUOTED"],
  ])("refuses %s → %s", (from, to) => {
    expect(canTransition(from, to)).toBe(false);
  });

  it("throws on an illegal change, so a caller cannot ignore it", () => {
    expect(() => assertTransition("TERMINATED", "PAYOUT_ACTIVE")).toThrow(/illegal/);
    expect(() => assertTransition("PAYOUT_ACTIVE", "TERMINATED")).not.toThrow();
  });

  it("treats Terminated as final", () => {
    expect(nextStatuses("TERMINATED")).toEqual([]);
  });

  it("can terminate from every other status (death can be reported at any time)", () => {
    for (const s of POLICY_STATUSES.filter((s) => s !== "TERMINATED")) {
      expect(canTransition(s, "TERMINATED")).toBe(true);
    }
  });

  it("calls a policy live once paid for and until it ends", () => {
    expect(isLive("QUOTED")).toBe(false);
    expect(isLive("PENDING_PAYMENT")).toBe(false);
    expect(isLive("ACTIVE_ACCUMULATING")).toBe(true);
    expect(isLive("PAYOUT_SUSPENDED")).toBe(true);
    expect(isLive("TERMINATED")).toBe(false);
  });
});
