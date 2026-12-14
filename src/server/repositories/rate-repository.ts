import type { DbClient } from "../db";

export interface RateRecord {
  id: string;
  productCode: string;
  guaranteedRateBps: number;
  effectiveFrom: Date;
  effectiveTo: Date | null;
}

export interface RateRepository {
  /** The guaranteed rate in force for a product at an instant, or null if none is set. */
  findEffective(productCode: string, at: Date): Promise<RateRecord | null>;
}

export function prismaRateRepository(client: DbClient): RateRepository {
  return {
    async findEffective(productCode, at) {
      return client.rate.findFirst({
        where: {
          productCode,
          effectiveFrom: { lte: at },
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }],
        },
        orderBy: { effectiveFrom: "desc" },
        select: { id: true, productCode: true, guaranteedRateBps: true, effectiveFrom: true, effectiveTo: true },
      });
    },
  };
}
