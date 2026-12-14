"use server";

import type { QuoteResult } from "@/domain/annuity/engine";
import { illustrationSchema } from "@/lib/validation/quote";
import { services } from "../container";
import { runAction, type ActionState } from "./action";

/**
 * Public on purpose: anyone may see an illustration. It saves nothing and collects no
 * personal data. (In production this action would sit behind a per-IP rate limit.)
 */
export async function illustrateQuoteAction(
  _prev: ActionState<QuoteResult>,
  formData: FormData,
): Promise<ActionState<QuoteResult>> {
  return runAction(illustrationSchema, formData, (input) =>
    services.quotes.illustrate({
      age: input.age,
      lumpSumMinor: input.lumpSum,
      monthlyContributionMinor: input.monthlyContribution,
      payoutStartDate: input.payoutStartMonth,
      incomeEscalationBps: input.incomeEscalationBps,
    }),
  );
}
