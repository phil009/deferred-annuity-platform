import { describe, expect, it } from "vitest";
import { MAX_COLLECTION_ATTEMPTS, afterFailedAttempt } from "./retry";

const failedAt = new Date("2027-01-05T06:00:00Z");
const days = (n: number) => new Date(failedAt.getTime() + n * 24 * 60 * 60 * 1000);

describe("afterFailedAttempt", () => {
  it("retries after 1, 3 and then 7 days", () => {
    expect(afterFailedAttempt(1, failedAt)).toEqual({ status: "FAILED", nextAttemptAt: days(1) });
    expect(afterFailedAttempt(2, failedAt)).toEqual({ status: "FAILED", nextAttemptAt: days(3) });
    expect(afterFailedAttempt(3, failedAt)).toEqual({ status: "FAILED", nextAttemptAt: days(7) });
  });

  it(`gives up after ${MAX_COLLECTION_ATTEMPTS} attempts and marks the contribution missed`, () => {
    expect(afterFailedAttempt(MAX_COLLECTION_ATTEMPTS, failedAt)).toEqual({ status: "MISSED" });
    expect(afterFailedAttempt(MAX_COLLECTION_ATTEMPTS + 1, failedAt)).toEqual({ status: "MISSED" });
  });
});
