/**
 * The job queue and the daily run against a real Postgres. The in-memory tests cannot
 * prove that FOR UPDATE SKIP LOCKED hands concurrent workers disjoint jobs, or that
 * overlapping cron runs charge a contribution, or pay an income, once. These do.
 *
 * Test jobs use their own type and a run time far in the past, so they never mix with
 * real queued work, and they are deleted afterwards (jobs are not audit data).
 */
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/server/auth/guards";
import { db } from "@/server/db";
import { InMemoryDocumentStorage } from "@/server/documents/document-storage";
import { createDailyRun } from "@/server/jobs/daily-run";
import { mockKycVerifier } from "@/server/kyc/kyc-verifier";
import { MOCK_TOKENS, MockPaymentGateway } from "@/server/payments/mock-payment-gateway";
import { MOCK_PAYOUT_ACCOUNTS, MockPayoutGateway } from "@/server/payments/mock-payout-gateway";
import type { ChargeRequest, PaymentGateway } from "@/server/payments/payment-gateway";
import type { PayoutGateway } from "@/server/payments/payout-gateway";
import { prismaRepositories, prismaUnitOfWork } from "@/server/repositories/prisma-unit-of-work";
import { createContributionService } from "@/server/services/contribution-service";
import { createPayoutService } from "@/server/services/payout-service";
import { createProofOfLifeService } from "@/server/services/proof-of-life-service";
import { createPurchaseService } from "@/server/services/purchase-service";
import { addMonths, isoDateToUtc, todayInLagos } from "@/domain/calendar";

const prisma = db();
const TEST_JOB_TYPE = "it.noop";

afterAll(() => prisma.$disconnect());

describe("job queue on Postgres", () => {
  // A unique moment in 2001: only this run's jobs are due at it.
  const runAt = new Date(Date.UTC(2001, 0, 1) + randomInt(1_000_000_000));
  const repos = prismaRepositories(prisma);

  beforeAll(async () => {
    await prisma.job.deleteMany({ where: { type: TEST_JOB_TYPE } });
    for (let i = 0; i < 20; i++) {
      await repos.jobs.enqueue({ type: TEST_JOB_TYPE, payload: { i }, dedupeKey: `it:${randomUUID()}`, runAt });
    }
  });
  // Removed before the daily run below, which would otherwise reclaim them as stale.
  afterAll(() => prisma.job.deleteMany({ where: { type: TEST_JOB_TYPE } }));

  it("does not enqueue the same unit of work twice", async () => {
    const dedupeKey = `it:${randomUUID()}`;
    const job = { type: TEST_JOB_TYPE, payload: {}, dedupeKey, runAt: new Date(Date.UTC(2999, 0, 1)) }; // never due
    expect(await repos.jobs.enqueue(job)).toBe(true);
    expect(await repos.jobs.enqueue(job)).toBe(false);
    expect(await prisma.job.count({ where: { dedupeKey } })).toBe(1);
  });

  it("gives workers claiming at the same time disjoint jobs", async () => {
    const claim = (workerId: string) =>
      repos.jobs.claimBatch({ workerId, now: runAt, limit: 8, staleBefore: new Date(0) });

    const batches = await Promise.all([claim("w1"), claim("w2"), claim("w3")]);
    const rest = await claim("w4");

    const ids = [...batches, rest].flat().map((j) => j.id);
    expect(new Set(ids).size).toBe(ids.length); // no job claimed twice
    const ours = await prisma.job.findMany({ where: { type: TEST_JOB_TYPE, runAt } });
    expect(ours).toHaveLength(20);
    expect(ids.sort()).toEqual(ours.map((j) => j.id).sort()); // every job claimed exactly once
    expect(ours.every((j) => j.status === "RUNNING" && j.attempts === 1)).toBe(true);
    for (const batch of batches) expect(batch.length).toBeLessThanOrEqual(8);
  });

  it("claims a job again only once its worker is presumed dead", async () => {
    const [job] = await prisma.job.findMany({ where: { type: TEST_JOB_TYPE, runAt }, take: 1 });
    const lockedAt = job!.lockedAt!;
    const fresh = await repos.jobs.claimBatch({ workerId: "w5", now: runAt, limit: 50, staleBefore: lockedAt });
    expect(fresh).toHaveLength(0);

    const later = new Date(lockedAt.getTime() + 1);
    const stale = await repos.jobs.claimBatch({ workerId: "w5", now: runAt, limit: 50, staleBefore: later });
    expect(stale.map((j) => j.id)).toContain(job!.id);
    expect(stale.find((j) => j.id === job!.id)!.attempts).toBe(2);
  });
});

describe("daily run on Postgres", () => {
  const gateway = new MockPaymentGateway();
  const bank = new MockPayoutGateway();
  let releaseProviders!: () => void;
  const released = new Promise<void>((r) => (releaseProviders = r));
  /** Both providers hold their answers until released, so two runs are in flight at once. */
  const slowGateway: PaymentGateway = {
    async charge(req: ChargeRequest) {
      await released;
      return gateway.charge(req);
    },
  };
  const slowBank: PayoutGateway = {
    async send(req) {
      await released;
      return bank.send(req);
    },
  };
  const clock = () => new Date();
  const purchase = createPurchaseService({
    uow: prismaUnitOfWork,
    clock,
    features: () => ({ incomeEscalation: false }),
    payments: gateway,
    kyc: mockKycVerifier,
    hashNin: (nin) => `it-${nin}-${randomUUID()}`,
    newPolicyNumber: () => `LCA-IT${randomUUID().slice(0, 8).toUpperCase()}`,
  });
  const contributions = createContributionService({ uow: prismaUnitOfWork, clock, payments: slowGateway });
  const payouts = createPayoutService({ uow: prismaUnitOfWork, clock, gateway: slowBank });
  const proofOfLife = createProofOfLifeService({
    uow: prismaUnitOfWork,
    clock,
    storage: new InMemoryDocumentStorage(),
  });
  const dailyRun = createDailyRun({ uow: prismaUnitOfWork, clock, contributions, purchase, payouts, proofOfLife });

  let contributionId: string;
  let idempotencyKey: string;
  let incomePolicyId: string;
  const thisMonth = `${todayInLagos(new Date()).slice(0, 7)}-01`;

  async function buyPolicy(monthlyContributionMinor: number) {
    const userId = randomUUID();
    let user: CurrentUser = { id: userId, email: `it-${userId}@test.example`, role: "CUSTOMER", customerId: null };
    await prisma.user.create({ data: { id: user.id, email: user.email, role: "CUSTOMER" } });

    const policy = await purchase.submitApplication(user, {
      plan: {
        lumpSumMinor: 500_000_00,
        monthlyContributionMinor,
        payoutStartDate: `${new Date().getUTCFullYear() + 25}-01-01`,
        incomeEscalationBps: 0,
        contributionDay: 1,
      },
      beneficiaries: [{ fullName: "Test Beneficiary", relationship: "Child", phone: null, shareBps: 10_000 }],
      kyc: {
        fullName: "Jobs Tester",
        dateOfBirth: "1982-05-05",
        phone: "08030000001",
        addressLine: "2 Test Street",
        city: "Ikeja",
        state: "Lagos",
        nin: String(randomInt(10_000_000_000, 99_999_999_999)),
      },
    });
    const customer = await prisma.customer.findUniqueOrThrow({ where: { userId } });
    user = { ...user, customerId: customer.id };
    await purchase.acceptQuote(user, policy.id);
    await purchase.payInitial(user, policy.id, MOCK_TOKENS.success);
    return { user, policyId: policy.id };
  }

  beforeAll(async () => {
    const { policyId } = await buyPolicy(20_000_00);

    // A monthly contribution that falls due today.
    idempotencyKey = `contribution:${policyId}:it-due-today`;
    const due = await prisma.contribution.create({
      data: {
        policyId,
        type: "MONTHLY",
        amountMinor: BigInt(20_000_00),
        dueDate: new Date(`${todayInLagos(new Date())}T00:00:00Z`),
        idempotencyKey,
      },
    });
    contributionId = due.id;

    // A second policy, backdated so that its income starts this month.
    // Lump sum only: backdating a monthly plan creates months of contributions, and income rightly
    // waits a day if one of them is being collected when its turn comes.
    const income = await buyPolicy(0);
    incomePolicyId = income.policyId;
    await payouts.changeAccount(income.user, incomePolicyId, MOCK_PAYOUT_ACCOUNTS.valid);
    const boughtAt = isoDateToUtc(addMonths(thisMonth, -24));
    await prisma.policy.update({
      where: { id: incomePolicyId },
      data: { activatedAt: boughtAt, payoutStartDate: isoDateToUtc(thisMonth) },
    });
    await prisma.contribution.updateMany({
      where: { policyId: incomePolicyId, status: "PAID" },
      data: { paidAt: boughtAt, dueDate: boughtAt },
    });
  });

  const transfersFor = (policyId: string) =>
    bank.transfers.filter((t) => t.idempotencyKey.startsWith(`payout:${policyId}:`));

  it("charges and pays once, even when two runs overlap and a third follows", async () => {
    const first = dailyRun.run({ actor: null, workerId: "it-run-1" });
    const second = dailyRun.run({ actor: null, workerId: "it-run-2" });
    const outcomes = Promise.allSettled([first, second]);
    // Let both runs enqueue and claim before the provider answers.
    await new Promise((r) => setTimeout(r, 500));
    releaseProviders();
    const settled = await outcomes;
    expect(settled.map((s) => s.status)).toEqual(["fulfilled", "fulfilled"]);

    await dailyRun.run({ actor: null, workerId: "it-run-3" });

    const charges = gateway.charges.filter((c) => c.idempotencyKey.startsWith(`${idempotencyKey}:`));
    expect(charges.map((c) => c.idempotencyKey)).toEqual([`${idempotencyKey}:attempt-1`]);

    const contribution = await prisma.contribution.findUniqueOrThrow({ where: { id: contributionId } });
    expect(contribution.status).toBe("PAID");
    expect(contribution.attemptCount).toBe(1);

    const jobs = await prisma.job.findMany({ where: { payload: { equals: { contributionId } } } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.status).toBe("SUCCEEDED");

    // The income started once and its first month was paid once.
    expect(transfersFor(incomePolicyId).map((t) => t.idempotencyKey)).toEqual([
      `payout:${incomePolicyId}:${thisMonth.slice(0, 7)}:attempt-1`,
    ]);
    const policy = await prisma.policy.findUniqueOrThrow({
      where: { id: incomePolicyId },
      include: { payouts: true, payoutSchedule: true },
    });
    expect(policy.status).toBe("PAYOUT_ACTIVE");
    expect(policy.payouts).toHaveLength(1);
    expect(policy.payouts[0]).toMatchObject({ status: "PAID", attemptCount: 1 });
    expect(policy.payouts[0]!.amountMinor).toBe(policy.payoutSchedule!.monthlyAmountMinor);

    const runs = await prisma.auditLog.count({
      where: { action: "jobs.daily_run", metadata: { path: ["workerId"], string_starts_with: "it-run-" } },
    });
    expect(runs).toBeGreaterThanOrEqual(3);
  });

  it("sends one transfer when ten workers pay the same payout at the same moment", async () => {
    const nextMonth = addMonths(thisMonth, 1);
    const payout = await prisma.payout.create({
      data: {
        policyId: incomePolicyId,
        periodStart: isoDateToUtc(nextMonth),
        amountMinor: BigInt(1_000_00),
        idempotencyKey: `payout:${incomePolicyId}:${nextMonth.slice(0, 7)}`,
      },
    });
    const outcomes = await Promise.all(Array.from({ length: 10 }, () => payouts.pay(payout.id)));

    expect(outcomes.filter((o) => o === "paid")).toHaveLength(1);
    expect(outcomes.filter((o) => o === "skipped")).toHaveLength(9);
    expect(transfersFor(incomePolicyId).filter((t) => t.idempotencyKey.includes(nextMonth.slice(0, 7)))).toHaveLength(
      1,
    );
  });

  it("cannot store two payouts for the same policy and month", async () => {
    await expect(
      prisma.payout.create({
        data: {
          policyId: incomePolicyId,
          periodStart: isoDateToUtc(thisMonth),
          amountMinor: BigInt(1_000_00),
          idempotencyKey: `it:${randomUUID()}`, // a different key does not get around it
        },
      }),
    ).rejects.toThrow(/Unique constraint/);
  });
});
