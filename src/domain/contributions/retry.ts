import { addDays, startOfDayInLagos, todayInLagos } from "../calendar";

/**
 * What happens after a failed collection. A declined payment is retried after 1, 3 and then
 * 7 days (an attempt on the due date plus three retries spread over about a fortnight).
 * After that the contribution is marked missed; the policy stays active, but the missed
 * money is not in the fund, so the projected income falls.
 */
export const RETRY_DELAYS_DAYS = [1, 3, 7] as const;
export const MAX_COLLECTION_ATTEMPTS = RETRY_DELAYS_DAYS.length + 1;

export type AfterFailure = { status: "FAILED"; nextAttemptAt: Date } | { status: "MISSED" };

/**
 * The start of the day `days` after a failure. A whole day rather than an exact time: the
 * daily run would otherwise start a few seconds too early and the retry would slip a day.
 */
export function retryDay(failedAt: Date, days: number): Date {
  return startOfDayInLagos(addDays(todayInLagos(failedAt), days));
}

/** `attempts` is how many attempts have been made, including the one that just failed. */
export function afterFailedAttempt(attempts: number, failedAt: Date): AfterFailure {
  if (attempts >= MAX_COLLECTION_ATTEMPTS) return { status: "MISSED" };
  const delay = RETRY_DELAYS_DAYS[Math.max(0, attempts - 1)];
  return { status: "FAILED", nextAttemptAt: retryDay(failedAt, delay) };
}
