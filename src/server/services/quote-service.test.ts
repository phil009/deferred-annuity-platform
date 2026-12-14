import { beforeEach, describe, expect, it } from "vitest";
import { AppError } from "../errors";
import { InMemoryStore, inMemoryUnitOfWork } from "../repositories/in-memory";
import { createQuoteService } from "./quote-service";

let store: InMemoryStore;
let escalation = false;
const service = () =>
  createQuoteService({
    uow: inMemoryUnitOfWork(store),
    clock: () => new Date("2026-12-13T10:00:00Z"),
    features: () => ({ incomeEscalation: escalation }),
  });

const input = {
  age: 45,
  lumpSumMinor: 5_000_000_00,
  monthlyContributionMinor: 50_000_00,
  payoutStartDate: "2046-06-01",
  incomeEscalationBps: 0,
};

beforeEach(() => {
  escalation = false;
  store = new InMemoryStore();
  store.rates.push(
    {
      id: "old",
      productCode: "DEFERRED_ANNUITY",
      guaranteedRateBps: 600,
      effectiveFrom: new Date("2025-01-01T00:00:00Z"),
      effectiveTo: new Date("2026-01-01T00:00:00Z"),
    },
    {
      id: "current",
      productCode: "DEFERRED_ANNUITY",
      guaranteedRateBps: 800,
      effectiveFrom: new Date("2026-01-01T00:00:00Z"),
      effectiveTo: null,
    },
  );
});

describe("illustrate", () => {
  it("prices with the rate in force today and saves nothing", async () => {
    const q = await service().illustrate(input);
    expect(q.guaranteedRateBps).toBe(800);
    expect(q.projectedMonthlyIncomeMinor).toBeGreaterThan(0);
    expect(store.policies.size).toBe(0);
    expect(store.audit).toHaveLength(0);
  });

  it("maps product-rule failures onto the form's fields", async () => {
    try {
      await service().illustrate({
        ...input,
        lumpSumMinor: 0,
        monthlyContributionMinor: 0,
        payoutStartDate: "2020-01-01",
      });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect((e as AppError).details?.fieldErrors).toEqual({
        lumpSum: ["Enter a lump sum, a monthly contribution, or both."],
        payoutStartMonth: ["Choose a payout start date in the future."],
      });
    }
  });

  it("rejects a rising income while the feature flag is off", async () => {
    await expect(service().illustrate({ ...input, incomeEscalationBps: 300 })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    escalation = true;
    expect((await service().illustrate({ ...input, incomeEscalationBps: 300 })).incomeEscalationBps).toBe(300);
  });
});
