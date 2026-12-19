/**
 * Ending a policy and the staff reads, against a real Postgres. The in-memory tests cannot
 * prove that a death report and a payment running at the same moment stay consistent, nor
 * that the generated column, the partial unique index and the paging queries do their job.
 */
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, addMonths, isoDateToUtc, todayInLagos } from "@/domain/calendar";
import type { CurrentUser } from "@/server/auth/guards";
import { db } from "@/server/db";
import { mockKycVerifier } from "@/server/kyc/kyc-verifier";
import { MOCK_TOKENS, MockPaymentGateway } from "@/server/payments/mock-payment-gateway";
import { MOCK_PAYOUT_ACCOUNTS, MockPayoutGateway } from "@/server/payments/mock-payout-gateway";
import { prismaUnitOfWork } from "@/server/repositories/prisma-unit-of-work";
import { createDeathService } from "@/server/services/death-service";
import { createOperationsService } from "@/server/services/operations-service";
import { createPayoutService } from "@/server/services/payout-service";
import { createPurchaseService } from "@/server/services/purchase-service";

const prisma = db();
const uow = prismaUnitOfWork;
const clock = () => new Date();
const today = todayInLagos(clock());
const thisMonth = `${today.slice(0, 7)}-01`;

const bank = new MockPayoutGateway();
const payouts = createPayoutService({ uow, clock, gateway: bank });
const deaths = createDeathService({ uow, clock });
const operations = createOperationsService({ uow });
const purchase = createPurchaseService({
  uow,
  clock,
  features: () => ({ incomeEscalation: false }),
  payments: new MockPaymentGateway(),
  kyc: mockKycVerifier,
  hashNin: (nin) => `it-${nin}-${randomUUID()}`,
  newPolicyNumber: () => `LCA-IT${randomUUID().slice(0, 8).toUpperCase()}`,
});

const officer: CurrentUser = {
  id: randomUUID(),
  email: `it-officer-${randomUUID()}@test.example`,
  role: "OPERATIONS_OFFICER",
  customerId: null,
};

/** A policy whose income starts this month, with the first payment queued but not sent. */
async function policyWithPaymentDue(fullName = "Operations Tester") {
  const userId = randomUUID();
  let user: CurrentUser = { id: userId, email: `it-${userId}@test.example`, role: "CUSTOMER", customerId: null };
  await prisma.user.create({ data: { id: user.id, email: user.email, role: "CUSTOMER" } });
  const policy = await purchase.submitApplication(user, {
    plan: {
      lumpSumMinor: 5_000_000_00,
      monthlyContributionMinor: 0,
      payoutStartDate: `${Number(today.slice(0, 4)) + 10}-01-01`,
      incomeEscalationBps: 0,
      contributionDay: 1,
    },
    beneficiaries: [{ fullName: "Test Beneficiary", relationship: "Child", phone: null, shareBps: 10_000 }],
    kyc: {
      fullName,
      dateOfBirth: "1962-05-05",
      phone: "08030000001",
      addressLine: "2 Test Street",
      city: "Ikeja",
      state: "Lagos",
      nin: String(randomInt(10_000_000_000, 99_999_999_999)),
    },
  });
  user = { ...user, customerId: policy.customerId };
  await purchase.acceptQuote(user, policy.id);
  await purchase.payInitial(user, policy.id, MOCK_TOKENS.success);
  await payouts.changeAccount(user, policy.id, MOCK_PAYOUT_ACCOUNTS.valid);
  await prisma.policy.update({
    where: { id: policy.id },
    data: { activatedAt: isoDateToUtc(addMonths(thisMonth, -24)), payoutStartDate: isoDateToUtc(thisMonth) },
  });
  await prisma.contribution.updateMany({
    where: { policyId: policy.id },
    data: { paidAt: isoDateToUtc(addMonths(thisMonth, -24)) },
  });
  expect(await payouts.start(policy.id)).toBe("started");
  const payout = await prisma.payout.findFirstOrThrow({ where: { policyId: policy.id } });
  // Started here, not by the daily run: its queued job would otherwise be left for the next one.
  await prisma.job.deleteMany({ where: { payload: { equals: { payoutId: payout.id } } } });
  return { user, policyId: policy.id, policyNumber: policy.policyNumber, payoutId: payout.id };
}

const report = (p: { policyId: string; policyNumber: string }, dateOfDeath: string) =>
  deaths.report(officer, p.policyId, { dateOfDeath, confirmPolicyNumber: p.policyNumber });

const eventsOf = (policyId: string) =>
  prisma.domainEvent.findMany({ where: { aggregateId: policyId }, orderBy: { occurredAt: "asc" } });

beforeAll(() => prisma.user.create({ data: { id: officer.id, email: officer.email, role: "OPERATIONS_OFFICER" } }));
afterAll(() => prisma.$disconnect());

describe("a death report on Postgres", () => {
  it("raises one claim when two officers report the same death at once", async () => {
    const p = await policyWithPaymentDue();
    const results = await Promise.allSettled([report(p, today), report(p, today), report(p, today)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await eventsOf(p.policyId)).map((e) => e.type)).toEqual(["ClaimRaised"]);
    expect(await prisma.policyStatusHistory.count({ where: { policyId: p.policyId, toStatus: "TERMINATED" } })).toBe(1);
    expect(await prisma.policy.findUniqueOrThrow({ where: { id: p.policyId } })).toMatchObject({
      status: "TERMINATED",
      terminationReason: "DEATH",
      deathReportedById: officer.id,
    });
  });

  it("accounts for a payment running at the same moment exactly once, whichever wins", async () => {
    // The customer died before the month was due, so if the money goes out it was overpaid.
    const died = addDays(thisMonth, -1);
    for (let i = 0; i < 12; i++) {
      const p = await policyWithPaymentDue();
      // Each side in turn gets a head start, longer every round, so the two meet at different points.
      const headStart = () => new Promise((r) => setTimeout(r, i * 4));
      await Promise.all(
        i % 2 === 0
          ? [headStart().then(() => payouts.pay(p.payoutId)), report(p, died)]
          : [payouts.pay(p.payoutId), headStart().then(() => report(p, died))],
      );

      const payout = await prisma.payout.findUniqueOrThrow({ where: { id: p.payoutId } });
      const sent = bank.transfers.filter((t) => t.idempotencyKey.startsWith(`payout:${p.policyId}:`)).length;
      expect(payout.status).toBe(sent === 1 ? "PAID" : "CANCELLED");

      const [claim, ...later] = await eventsOf(p.policyId);
      const payload = claim!.payload as { incomeOverpaidMinor: number; paymentsInFlight: number };
      // Either the claim already includes the transfer, or it says one is unsettled and the result follows.
      const inClaim = payload.incomeOverpaidMinor > 0 ? 1 : 0;
      expect(inClaim + later.length).toBe(sent);
      expect(payload.paymentsInFlight).toBe(later.length);
    }
  });

  it("cannot store a second claim for a policy", async () => {
    const p = await policyWithPaymentDue();
    await report(p, today);
    await expect(
      prisma.domainEvent.create({
        data: { type: "ClaimRaised", aggregateType: "policy", aggregateId: p.policyId, payload: {} },
      }),
    ).rejects.toThrow(/Unique constraint/);
  });
});

describe("staff reads on Postgres", () => {
  it("finds policies by number, name and email, and treats % and _ as ordinary characters", async () => {
    const name = `Zz${randomUUID().slice(0, 8)}`;
    const p = await policyWithPaymentDue(`${name} Tester`);
    for (const text of [p.policyNumber.toLowerCase(), name.toUpperCase(), p.user.email.slice(3, 30)]) {
      const { items } = await operations.searchPolicies(officer, { text });
      expect(items.map((i) => i.id)).toEqual([p.policyId]);
    }
    expect((await operations.searchPolicies(officer, { text: "%" })).items).toEqual([]);
    expect((await operations.searchPolicies(officer, { text: name.replace("z", "_") })).items).toEqual([]);
    expect((await operations.searchPolicies(officer, { text: name, status: "TERMINATED" })).items).toEqual([]);
  });

  it("shows a policy's whole audit trail, including entries about its payments", async () => {
    const p = await policyWithPaymentDue();
    await payouts.pay(p.payoutId);
    const { items } = await operations.auditTrail(officer, { policyNumber: p.policyNumber });
    expect(items.map((i) => i.action)).toEqual([
      "payout.paid", // attached to the payout, found through its policy
      "policy.payout_started",
      "policy.payout_account_changed",
      "policy.activated",
      "payment.succeeded",
      "policy.quote_accepted",
      "policy.quoted",
    ]);
    const byCustomer = await operations.auditTrail(officer, { policyNumber: p.policyNumber, actor: "CUSTOMER" });
    expect(new Set(byCustomer.items.map((i) => i.actorEmail))).toEqual(new Set([p.user.email]));
  });

  it("pages through the audit log without repeats", async () => {
    const one = await operations.auditTrail(officer, {});
    const two = await operations.auditTrail(officer, { afterId: one.nextId! });
    const ids = [...one.items, ...two.items].map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(one.items.at(-1)!.createdAt.getTime()).toBeGreaterThanOrEqual(two.items[0]!.createdAt.getTime());
  });

  it("counts policies by status", async () => {
    const { policies } = await operations.overview(officer);
    expect(policies.TERMINATED).toBe(await prisma.policy.count({ where: { status: "TERMINATED" } }));
  });
});
