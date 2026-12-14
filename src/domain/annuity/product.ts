import type { Kobo } from "../money";

/** Product rules for the LifeCore Deferred Life Annuity. All money in kobo. */
export const PRODUCT = {
  code: "DEFERRED_ANNUITY",
  name: "LifeCore Deferred Life Annuity",
  minEntryAge: 18,
  maxEntryAge: 75,
  minPayoutAge: 50,
  maxPayoutAge: 85,
  /** Income cannot start until the plan has been saving for at least this long. */
  minDeferralMonths: 12,
  minLumpSumMinor: 100_000_00 as Kobo, // ₦100,000
  maxLumpSumMinor: 1_000_000_000_00 as Kobo, // ₦1bn
  minMonthlyContributionMinor: 5_000_00 as Kobo, // ₦5,000
  maxMonthlyContributionMinor: 10_000_000_00 as Kobo, // ₦10m
  /** Yearly income increases offered when the FEATURE_INCOME_ESCALATION flag is on. */
  escalationOptionsBps: [0, 300, 500] as const,
  quoteValidityDays: 30,
} as const;
