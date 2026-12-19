import { addDays, addMonths, compareDates, type IsoDate } from "../calendar";

/**
 * When a customer receiving income must prove they are alive.
 *
 * A check falls due every 6 months after income starts. It opens 30 days before its due
 * date, so there is time to respond, and payments continue for a 30-day grace period after
 * it. Only when the grace period ends with no evidence are payments suspended.
 */
export const CHECK_INTERVAL_MONTHS = 6;
export const OPENS_DAYS_BEFORE_DUE = 30;
export const GRACE_DAYS = 30;
export const RESUBMIT_DAYS = 14;

export interface CheckInput {
  firstPaymentDate: IsoDate;
  today: IsoDate;
  /** The due date of the newest check already opened. */
  lastCheckDueDate: IsoDate | null;
  /** The day the most recently approved evidence was sent in. */
  lastSatisfiedOn: IsoDate | null;
}

export interface CheckToOpen {
  dueDate: IsoDate;
  graceEndsOn: IsoDate;
}

const later = (a: IsoDate, b: IsoDate) => (compareDates(a, b) >= 0 ? a : b);

/**
 * The check that should be opened today, or null. If several were skipped (a long
 * suspension, or the job not running), only the latest is opened: one proof covers the rest.
 */
export function checkToOpen(input: CheckInput): CheckToOpen | null {
  let dueDate: IsoDate | null = null;
  for (let k = 1; ; k++) {
    const candidate = addMonths(input.firstPaymentDate, k * CHECK_INTERVAL_MONTHS);
    if (compareDates(addDays(candidate, -OPENS_DAYS_BEFORE_DUE), input.today) > 0) break;
    dueDate = candidate;
  }
  if (!dueDate) return null;
  if (input.lastCheckDueDate && compareDates(input.lastCheckDueDate, dueDate) >= 0) return null;
  const opensOn = addDays(dueDate, -OPENS_DAYS_BEFORE_DUE);
  if (input.lastSatisfiedOn && compareDates(input.lastSatisfiedOn, opensOn) >= 0) return null;
  // A check opened late still gives the full grace period from the day the customer hears about it.
  return { dueDate, graceEndsOn: addDays(later(dueDate, input.today), GRACE_DAYS) };
}

/** Evidence rejected near (or after) the end of the grace period: allow time to send something better. */
export function graceAfterRejection(graceEndsOn: IsoDate, today: IsoDate): IsoDate {
  return later(graceEndsOn, addDays(today, RESUBMIT_DAYS));
}
