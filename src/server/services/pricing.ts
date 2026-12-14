import { priceQuote, type QuoteInput, type QuoteIssue, type QuoteResult } from "@/domain/annuity/engine";
import { ILLUSTRATIVE_MAKEHAM } from "@/domain/annuity/mortality";
import { PRODUCT } from "@/domain/annuity/product";
import { AppError, validationError } from "../errors";
import type { Repositories } from "../repositories";

export interface Features {
  /** FEATURE_INCOME_ESCALATION: offer a yearly-rising income. */
  incomeEscalation: boolean;
}

/**
 * Prices a plan with the guaranteed rate in force now. The price is always computed on the
 * server from stored rates: figures posted by a browser are never trusted.
 */
export async function priceWithCurrentRate(
  repos: Repositories,
  now: Date,
  input: QuoteInput,
  features: Features,
  /** Maps engine fields to the form's field names, so errors appear next to the right input. */
  fieldNames: Partial<Record<keyof QuoteInput, string>>,
): Promise<QuoteResult> {
  if (!features.incomeEscalation && (input.incomeEscalationBps ?? 0) !== 0) {
    throw validationError("Please check your plan details.", {
      incomeEscalationBps: ["A rising income is not available."],
    });
  }

  const rate = await repos.rates.findEffective(PRODUCT.code, now);
  if (!rate) throw new AppError("UNAVAILABLE", "Quotes are temporarily unavailable. Please try again later.");

  const outcome = priceQuote(input, { guaranteedRateBps: rate.guaranteedRateBps, mortality: ILLUSTRATIVE_MAKEHAM });
  if (!outcome.ok) throw validationError("Please check your plan details.", toFieldErrors(outcome.issues, fieldNames));
  return outcome.quote;
}

function toFieldErrors(issues: QuoteIssue[], fieldNames: Partial<Record<keyof QuoteInput, string>>) {
  const errors: Record<string, string[]> = {};
  for (const issue of issues) {
    const field = fieldNames[issue.field] ?? issue.field;
    (errors[field] ??= []).push(issue.message);
  }
  return errors;
}
