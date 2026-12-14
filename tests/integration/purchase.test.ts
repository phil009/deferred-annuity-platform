/**
 * The purchase flow against a real Postgres: Prisma repositories, real transactions and
 * real row locks. Proves the guarantees the in-memory unit tests can only imitate.
 *
 * Each run creates its own user with random identifiers. Audit rows are append-only by
 * design, so test data is left in the local database rather than deleted.
 */
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/server/auth/guards";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { mockKycVerifier } from "@/server/kyc/kyc-verifier";
import { MOCK_TOKENS, MockPaymentGateway } from "@/server/payments/mock-payment-gateway";
import type { ChargeRequest, PaymentGateway } from "@/server/payments/payment-gateway";
import { prismaRepositories, prismaUnitOfWork } from "@/server/repositories/prisma-unit-of-work";
import { createPurchaseService, type ApplicationInput } from "@/server/services/purchase-service";

const prisma = db();
const gateway = new MockPaymentGateway();

let releaseCharges!: () => void;
const chargesReleased = new Promise<void>((r) => (releaseCharges = r));
/** Holds every charge until released, so two requests are in flight at once. */
const slowGateway: PaymentGateway = {
  async charge(req: ChargeRequest) {
    await chargesReleased;
    return gateway.charge(req);
  },
};

const service = createPurchaseService({
  uow: prismaUnitOfWork,
  clock: () => new Date(),
  features: () => ({ incomeEscalation: false }),
  payments: slowGateway,
  kyc: mockKycVerifier,
  hashNin: (nin) => `it-${nin}-${randomUUID()}`,
  newPolicyNumber: () => `LCA-IT${randomUUID().slice(0, 8).toUpperCase()}`,
});

const userId = randomUUID();
let user: CurrentUser = { id: userId, email: `it-${userId}@test.example`, role: "CUSTOMER", customerId: null };

const nextYear = new Date().getUTCFullYear() + 25;
const application: ApplicationInput = {
  plan: {
    lumpSumMinor: 1_000_000_00,
    monthlyContributionMinor: 10_000_00,
    payoutStartDate: `${nextYear}-01-01`,
    incomeEscalationBps: 0,
    contributionDay: 1,
  },
  beneficiaries: [{ fullName: "Test Beneficiary", relationship: "Spouse", phone: null, shareBps: 10_000 }],
  kyc: {
    fullName: "Integration Tester",
    dateOfBirth: "1980-01-01",
    phone: "08030000000",
    addressLine: "1 Test Street",
    city: "Ikeja",
    state: "Lagos",
    nin: String(randomInt(10_000_000_000, 99_999_999_999)),
  },
};

beforeAll(async () => {
  await prisma.user.create({ data: { id: user.id, email: user.email, role: "CUSTOMER" } });
  const rate = await prisma.rate.findFirst({ where: { productCode: "DEFERRED_ANNUITY" } });
  if (!rate) throw new Error("Seed the database first (pnpm db:seed): no guaranteed rate found.");
});

afterAll(() => prisma.$disconnect());

describe("purchase flow on Postgres", () => {
  let policyId: string;

  it("saves the application, quote, beneficiaries and history in one transaction", async () => {
    const policy = await service.submitApplication(user, application);
    policyId = policy.id;
    const customer = await prisma.customer.findUniqueOrThrow({ where: { userId } });
    user = { ...user, customerId: customer.id };

    expect(policy.status).toBe("QUOTED");
    expect(customer.ninLast4).toBe(application.kyc!.nin.slice(-4));
    expect(await prisma.beneficiary.count({ where: { policyId } })).toBe(1);
    expect(await prisma.policyStatusHistory.count({ where: { policyId } })).toBe(1);
  });

  it("rolls back everything when pricing fails after the profile was created", async () => {
    const other = randomUUID();
    await prisma.user.create({ data: { id: other, email: `it-${other}@test.example`, role: "CUSTOMER" } });
    const actor: CurrentUser = { id: other, email: `it-${other}@test.example`, role: "CUSTOMER", customerId: null };
    const bad = {
      ...application,
      plan: { ...application.plan, payoutStartDate: "2020-01-01" },
      kyc: { ...application.kyc!, nin: String(randomInt(10_000_000_000, 99_999_999_999)) },
    };
    await expect(service.submitApplication(actor, bad)).rejects.toBeInstanceOf(AppError);
    expect(await prisma.customer.count({ where: { userId: other } })).toBe(0);
  });

  it("charges once, even when two payment requests race", async () => {
    await service.acceptQuote(user, policyId);

    const first = service.payInitial(user, policyId, MOCK_TOKENS.success);
    const second = service.payInitial(user, policyId, MOCK_TOKENS.success);
    const outcomes = Promise.allSettled([first, second]);
    // Let both requests reach the claim step before the provider answers.
    await new Promise((r) => setTimeout(r, 300));
    releaseCharges();
    const [a, b] = await outcomes;

    const fulfilled = [a, b].filter((r) => r.status === "fulfilled");
    const rejected = [a, b].filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ code: "CONFLICT" });
    expect(gateway.charges.filter((c) => c.idempotencyKey.startsWith(`payment:${policyId}:`))).toHaveLength(1);

    const policy = await prisma.policy.findUniqueOrThrow({ where: { id: policyId } });
    expect(policy.status).toBe("ACTIVE_ACCUMULATING");
    expect(policy.version).toBe(2);
    const contributions = await prisma.contribution.findMany({ where: { policyId } });
    expect(contributions.map((c) => [c.status, c.attemptCount])).toEqual([
      ["PAID", 1],
      ["PAID", 1],
    ]);
    const history = await prisma.policyStatusHistory.findMany({ where: { policyId }, orderBy: { createdAt: "asc" } });
    expect(history.map((h) => h.toStatus)).toEqual(["QUOTED", "PENDING_PAYMENT", "ACTIVE_ACCUMULATING"]);
    const audit = await prisma.auditLog.findMany({ where: { entityId: policyId }, orderBy: { createdAt: "asc" } });
    expect(audit.map((e) => e.action)).toEqual([
      "policy.quoted",
      "policy.quote_accepted",
      "payment.succeeded",
      "policy.activated",
    ]);
    expect(await prisma.notification.count({ where: { userId } })).toBe(1);
  });

  it("refuses a status change made with a stale version (optimistic lock)", async () => {
    const repos = prismaRepositories(prisma);
    const stale = await repos.policies.changeStatus({
      id: policyId,
      expectedVersion: 0,
      from: "ACTIVE_ACCUMULATING",
      to: "TERMINATED",
      reason: "stale write",
      actorId: null,
    });
    expect(stale).toBeNull();
    expect((await prisma.policy.findUniqueOrThrow({ where: { id: policyId } })).status).toBe("ACTIVE_ACCUMULATING");
  });

  it("refuses a second contribution with the same idempotency key", async () => {
    const repos = prismaRepositories(prisma);
    await expect(
      repos.contributions.createMany([
        {
          policyId,
          type: "LUMP_SUM",
          amountMinor: 1,
          dueDate: "2030-01-01",
          idempotencyKey: `contribution:${policyId}:initial`,
        },
      ]),
    ).rejects.toThrow();
  });
});
