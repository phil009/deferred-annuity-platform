/**
 * Money in the domain is an integer number of kobo (1 naira = 100 kobo).
 *
 * The domain uses JavaScript numbers restricted to safe integers: the largest amounts this
 * product can produce (a ₦1bn lump sum growing for 67 years) stay far below 2^53 kobo.
 * Repositories convert to and from BIGINT at the database boundary.
 */
export type Kobo = number;

export const KOBO_PER_NAIRA = 100;

export function assertMinorUnits(value: number, label = "amount"): asserts value is Kobo {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative whole number of kobo, got ${value}`);
  }
}

export function isMinorUnits(value: number): value is Kobo {
  return Number.isSafeInteger(value) && value >= 0;
}

const MAX_NAIRA_DIGITS = 13; // ₦9.99 trillion, far above any product limit

/**
 * Parses a naira amount typed by a person ("1,000,000", "₦2,500.50") into kobo.
 * Works on the digits as text, so it never suffers floating-point error. Returns null if invalid.
 */
export function parseNairaToKobo(input: string): Kobo | null {
  const cleaned = input.trim().replace(/^₦\s*/, "").replaceAll(",", "");
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) return null;
  const [, whole, fraction = ""] = match;
  if (whole.replace(/^0+(?=\d)/, "").length > MAX_NAIRA_DIGITS) return null;
  const kobo = Number(whole) * KOBO_PER_NAIRA + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(kobo) ? kobo : null;
}

const withKobo = new Intl.NumberFormat("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const wholeOnly = new Intl.NumberFormat("en-NG", { maximumFractionDigits: 0 });

/** Formats kobo as naira, e.g. 250050 → "₦2,500.50". */
export function formatNaira(kobo: Kobo, options: { wholeNaira?: boolean } = {}): string {
  const naira = kobo / KOBO_PER_NAIRA; // display only; never fed back into calculations
  return `₦${(options.wholeNaira ? wholeOnly : withKobo).format(naira)}`;
}

/** Converts kobo back to a plain naira string for form fields, e.g. 250050 → "2500.50". */
export function koboToNairaInput(kobo: Kobo): string {
  const whole = Math.floor(kobo / KOBO_PER_NAIRA);
  const fraction = kobo % KOBO_PER_NAIRA;
  return fraction === 0 ? String(whole) : `${whole}.${String(fraction).padStart(2, "0")}`;
}
