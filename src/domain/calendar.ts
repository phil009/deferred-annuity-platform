/**
 * Calendar dates as ISO strings ("2026-12-13"), with no time and no time zone.
 *
 * Policy dates (birth, payout start, contribution due dates) are calendar days, not
 * instants. Keeping them as plain strings avoids the off-by-one-day bugs that come from
 * converting midnight between time zones. `todayInLagos` is the only place a clock
 * instant becomes a date, using the company's time zone (West Africa Time).
 */
export type IsoDate = string;

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

function parts(date: IsoDate): [number, number, number] {
  const m = ISO.exec(date);
  if (!m) throw new RangeError(`not an ISO date: ${date}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function format(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function isValidIsoDate(value: string): boolean {
  const m = ISO.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
}

/** Negative, zero or positive, like a sort comparator. ISO strings sort chronologically. */
export function compareDates(a: IsoDate, b: IsoDate): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Whole calendar months from `from` to `to`, rounded towards the earlier date. */
export function monthsBetween(from: IsoDate, to: IsoDate): number {
  const [fy, fm, fd] = parts(from);
  const [ty, tm, td] = parts(to);
  const months = (ty - fy) * 12 + (tm - fm);
  if (months > 0 && td < fd) return months - 1;
  if (months < 0 && td > fd) return months + 1;
  return months;
}

/** Adds calendar months, clamping the day to the end of shorter months (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(date: IsoDate, months: number): IsoDate {
  const [y, m, d] = parts(date);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return format(year, month, Math.min(d, daysInMonth(year, month)));
}

/** Whole years between two dates: a person's age on `on` if born on `from`. */
export function wholeYearsBetween(from: IsoDate, on: IsoDate): number {
  return Math.floor(monthsBetween(from, on) / 12);
}

export function isFirstOfMonth(date: IsoDate): boolean {
  return parts(date)[2] === 1;
}

export function firstOfNextMonth(date: IsoDate): IsoDate {
  const [y, m] = parts(date);
  return addMonths(format(y, m, 1), 1);
}

export function firstOfMonth(date: IsoDate): IsoDate {
  const [y, m] = parts(date);
  return format(y, m, 1);
}

/** Today's date in Lagos (UTC+1, no daylight saving). */
export function todayInLagos(now: Date): IsoDate {
  const lagos = new Date(now.getTime() + 60 * 60 * 1000);
  return format(lagos.getUTCFullYear(), lagos.getUTCMonth() + 1, lagos.getUTCDate());
}

/** The instant a calendar day begins in Lagos. */
export function startOfDayInLagos(date: IsoDate): Date {
  return new Date(isoDateToUtc(date).getTime() - 60 * 60 * 1000);
}

/** A calendar date as a UTC-midnight Date, the form Prisma uses for DATE columns. */
export function isoDateToUtc(date: IsoDate): Date {
  const [y, m, d] = parts(date);
  return new Date(Date.UTC(y, m - 1, d));
}

export function utcToIsoDate(date: Date): IsoDate {
  return date.toISOString().slice(0, 10);
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function addDays(date: IsoDate, days: number): IsoDate {
  return utcToIsoDate(new Date(isoDateToUtc(date).getTime() + days * DAY_MS));
}

/** Calendar days from `from` to `to` (negative if `to` is earlier). */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return Math.round((isoDateToUtc(to).getTime() - isoDateToUtc(from).getTime()) / DAY_MS);
}

/** The same month with a different day. The caller keeps the day valid (1–28 always is). */
export function withDay(date: IsoDate, day: number): IsoDate {
  const [y, m] = parts(date);
  return format(y, m, Math.min(day, daysInMonth(y, m)));
}
