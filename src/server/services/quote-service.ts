import type { QuoteResult } from "@/domain/annuity/engine";
import { addMonths, todayInLagos, type IsoDate } from "@/domain/calendar";
import type { Kobo } from "@/domain/money";
import type { UnitOfWork } from "../repositories";
import { priceWithCurrentRate, type Features } from "./pricing";

export interface IllustrationInput {
  age: number;
  lumpSumMinor: Kobo;
  monthlyContributionMinor: Kobo;
  payoutStartDate: IsoDate;
  incomeEscalationBps: number;
}

export interface QuoteService {
  /**
   * A public, anonymous illustration. Nothing is saved and no personal data is collected:
   * the person gives an age, not a date of birth. The binding price is worked out again from
   * the verified date of birth when they apply.
   */
  illustrate(input: IllustrationInput): Promise<QuoteResult>;
}

export function createQuoteService(deps: {
  uow: UnitOfWork;
  clock: () => Date;
  features: () => Features;
}): QuoteService {
  return {
    async illustrate(input) {
      const now = deps.clock();
      const today = todayInLagos(now);
      return deps.uow((repos) =>
        priceWithCurrentRate(
          repos,
          now,
          {
            valuationDate: today,
            // Someone who is `age` today: exact enough for an illustration.
            dateOfBirth: addMonths(today, -12 * input.age),
            lumpSumMinor: input.lumpSumMinor,
            monthlyContributionMinor: input.monthlyContributionMinor,
            payoutStartDate: input.payoutStartDate,
            incomeEscalationBps: input.incomeEscalationBps,
          },
          deps.features(),
          {
            dateOfBirth: "age",
            lumpSumMinor: "lumpSum",
            monthlyContributionMinor: "monthlyContribution",
            payoutStartDate: "payoutStartMonth",
          },
        ),
      );
    },
  };
}
