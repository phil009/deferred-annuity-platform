/**
 * What happens after a failed collection. A declined payment is retried after 1, 3 and then
 * 7 days (an attempt on the due date plus three retries spread over about a fortnight).
 * After that the contribution is marked missed; the policy stays active, but the missed
 * money is not in the fund, so the projected income falls.
 */
export const RETRY_DELAYS_DAYS = [1, 3, 7] as const;
export const MAX_COLLECTION_ATTEMPTS = RETRY_DELAYS_DAYS.length + 1;

const DAY_MS = 24 * 60 * 60 * 1000;

export type AfterFailure = { status: "FAILED"; nextAttemptAt: Date } | { status: "MISSED" };

/** `attempts` is how many attempts have been made, including the one that just failed. */
export function afterFailedAttempt(attempts: number, failedAt: Date): AfterFailure {
  if (attempts >= MAX_COLLECTION_ATTEMPTS) return { status: "MISSED" };
  const delay = RETRY_DELAYS_DAYS[Math.max(0, attempts - 1)];
  return { status: "FAILED", nextAttemptAt: new Date(failedAt.getTime() + delay * DAY_MS) };
}
