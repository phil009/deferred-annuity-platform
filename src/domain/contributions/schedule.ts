import {
  addDays,
  addMonths,
  compareDates,
  daysBetween,
  firstOfMonth,
  monthsBetween,
  withDay,
  type IsoDate,
} from "../calendar";

/**
 * When monthly contributions fall due.
 *
 * The first monthly contribution is collected with the first payment, on activation. After
 * that one falls due on the policy's collection day in each following month. The count
 * matches the quote exactly: one monthly contribution for every whole month between
 * activation and the payout start, so the customer pays what they were quoted for.
 */
export interface ContributionTerms {
  activatedOn: IsoDate;
  /** 1–28, so the date exists in every month. */
  contributionDay: number;
  payoutStartDate: IsoDate;
}

export const REMINDER_LEAD_DAYS = 3;

/** Including the one paid on activation. */
export function totalMonthlyContributions(terms: ContributionTerms): number {
  return Math.max(0, monthsBetween(terms.activatedOn, terms.payoutStartDate));
}

/** Due dates after the activation payment, within (`after`, `until`]. */
export function monthlyDueDates(terms: ContributionTerms, range: { after?: IsoDate; until: IsoDate }): IsoDate[] {
  const dates: IsoDate[] = [];
  const start = firstOfMonth(terms.activatedOn);
  for (let k = 1; k < totalMonthlyContributions(terms); k++) {
    const due = withDay(addMonths(start, k), terms.contributionDay);
    if (compareDates(due, range.until) > 0) break;
    if (!range.after || compareDates(due, range.after) > 0) dates.push(due);
  }
  return dates;
}

/** A reminder goes out in the few days before a contribution is collected. */
export function isReminderDue(dueDate: IsoDate, today: IsoDate): boolean {
  const days = daysBetween(today, dueDate);
  return days >= 0 && days <= REMINDER_LEAD_DAYS;
}

/** The last day a reminder could be needed for: used to schedule contributions slightly ahead. */
export function schedulingHorizon(today: IsoDate): IsoDate {
  return addDays(today, REMINDER_LEAD_DAYS);
}
