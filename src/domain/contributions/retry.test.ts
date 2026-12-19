import { describe, expect, it } from "vitest";
import { MAX_COLLECTION_ATTEMPTS, afterFailedAttempt } from "./retry";

const failedAt = new Date("2027-01-05T06:00:05Z"); // 07:00:05 in Lagos
/** Midnight in Lagos (UTC+1) on a day in January 2027. */
const lagosMidnight = (day: number) => new Date(Date.UTC(2027, 0, day - 1, 23));

describe("afterFailedAttempt", () => {
  it("retries after 1, 3 and then 7 days", () => {
    expect(afterFailedAttempt(1, failedAt)).toEqual({ status: "FAILED", nextAttemptAt: lagosMidnight(6) });
    expect(afterFailedAttempt(2, failedAt)).toEqual({ status: "FAILED", nextAttemptAt: lagosMidnight(8) });
    expect(afterFailedAttempt(3, failedAt)).toEqual({ status: "FAILED", nextAttemptAt: lagosMidnight(12) });
  });

  it("is ready for the next day's run even though that run starts seconds earlier in the day", () => {
    const next = afterFailedAttempt(1, failedAt);
    const tomorrowsRun = new Date("2027-01-06T06:00:00Z");
    expect(next.status === "FAILED" && next.nextAttemptAt <= tomorrowsRun).toBe(true);
  });

  it(`gives up after ${MAX_COLLECTION_ATTEMPTS} attempts and marks the contribution missed`, () => {
    expect(afterFailedAttempt(MAX_COLLECTION_ATTEMPTS, failedAt)).toEqual({ status: "MISSED" });
    expect(afterFailedAttempt(MAX_COLLECTION_ATTEMPTS + 1, failedAt)).toEqual({ status: "MISSED" });
  });
});
