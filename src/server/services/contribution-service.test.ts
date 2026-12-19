import { beforeEach, describe, expect, it } from "vitest";
import type { CurrentUser } from "../auth/guards";
import { InMemoryDocumentStorage } from "../documents/document-storage";
import { AppError } from "../errors";
import { createDailyRun } from "../jobs/daily-run";
import { mockKycVerifier } from "../kyc/kyc-verifier";
import { MOCK_TOKENS, MockPaymentGateway } from "../payments/mock-payment-gateway";
import { MockPayoutGateway } from "../payments/mock-payout-gateway";
import type { PaymentGateway } from "../payments/payment-gateway";
import { InMemoryStore, inMemoryUnitOfWork } from "../repositories/in-memory";
import type { PolicyRecord } from "../repositories/policy-repository";
import { createContributionService } from "./contribution-service";
import { createNotificationService } from "./notification-service";
import { createPayoutService } from "./payout-service";
import { createPolicyService } from "./policy-service";
import { createProofOfLifeService } from "./proof-of-life-service";
import { createPurchaseService } from "./purchase-service";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const at = (iso: string) => new Date(`${iso}T06:00:00Z`); // 07:00 in Lagos, when the cron runs

const ada: CurrentUser = { id: "user-ada", email: "ada@mail.example", role: "CUSTOMER", customerId: null };
const bayo: CurrentUser = { id: "user-bayo", email: "bayo@mail.example", role: "CUSTOMER", customerId: null };
const officer: CurrentUser = {
  id: "ops-1",
  email: "ops@lifecore.example",
  role: "OPERATIONS_OFFICER",
  customerId: null,
};
const admin: CurrentUser = { id: "admin-1", email: "admin@lifecore.example", role: "ADMIN", customerId: null };

let store: InMemoryStore;
let gateway: MockPaymentGateway;
let payments: PaymentGateway;
let now: Date;

function services() {
  const uow = inMemoryUnitOfWork(store);
  const clock = () => now;
  const purchase = createPurchaseService({
    uow,
    clock,
    features: () => ({ incomeEscalation: false }),
    payments,
    kyc: mockKycVerifier,
    hashNin: (nin) => `hash:${[...nin].reverse().join("")}`,
    newPolicyNumber: () => `LCA-TEST-${store.policies.size + 1}`,
  });
  const contributions = createContributionService({ uow, clock, payments });
  const payouts = createPayoutService({ uow, clock, gateway: new MockPayoutGateway() });
  const proofOfLife = createProofOfLifeService({ uow, clock, storage: new InMemoryDocumentStorage() });
  const daily = createDailyRun({ uow, clock, contributions, purchase, payouts, proofOfLife });
  return { purchase, contributions, daily };
}

const runDaily = () => services().daily.run({ actor: null, workerId: "test" });

async function signedIn(user: CurrentUser): Promise<CurrentUser> {
  const record = await inMemoryUnitOfWork(store)((r) => r.users.findById(user.id));
  return { ...user, customerId: record!.customerId };
}

/** Ada buys a plan on 13 Dec 2026: ₦2m now plus ₦25,000 on the 5th of each month. */
async function activePolicy(user = ada, nin = "12345678901"): Promise<{ policy: PolicyRecord; me: CurrentUser }> {
  now = at("2026-12-13");
  const { purchase } = services();
  const quoted = await purchase.submitApplication(user, {
    plan: {
      lumpSumMinor: 2_000_000_00,
      monthlyContributionMinor: 25_000_00,
      payoutStartDate: "2046-01-01",
      incomeEscalationBps: 0,
      contributionDay: 5,
    },
    beneficiaries: [{ fullName: "Chidi Nwosu", relationship: "Spouse", phone: null, shareBps: 10_000 }],
    kyc: {
      fullName: "Adaeze Nwosu",
      dateOfBirth: "1980-03-15",
      phone: "08031234567",
      addressLine: "12 Admiralty Way",
      city: "Lekki",
      state: "Lagos",
      nin,
    },
  });
  const me = await signedIn(user);
  await purchase.acceptQuote(me, quoted.id);
  const policy = await purchase.payInitial(me, quoted.id, MOCK_TOKENS.success);
  gateway.charges.length = 0; // count only the monthly collections from here on
  store.notifications.length = 0;
  return { policy, me };
}

const monthly = (policyId: string) =>
  [...store.contributions.values()].filter(
    (c) => c.policyId === policyId && c.type === "MONTHLY" && c.dueDate > "2026-12-13",
  );

async function errorOf(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("expected an AppError");
}

beforeEach(() => {
  store = new InMemoryStore();
  store.clock = () => now;
  store.rates.push({
    id: "rate-1",
    productCode: "DEFERRED_ANNUITY",
    guaranteedRateBps: 800,
    effectiveFrom: new Date("2026-01-01T00:00:00Z"),
    effectiveTo: null,
  });
  for (const u of [ada, bayo, officer, admin]) store.users.set(u.id, { ...u, createdAt: new Date() });
  gateway = new MockPaymentGateway();
  payments = gateway;
});

describe("scheduling", () => {
  it("creates each month's contribution a few days ahead, once", async () => {
    const { policy } = await activePolicy();
    const { contributions } = services();

    now = at("2027-01-01");
    expect(await contributions.scheduleUpcoming()).toBe(0);
    now = at("2027-01-02");
    expect(await contributions.scheduleUpcoming()).toBe(1);
    expect(await contributions.scheduleUpcoming()).toBe(0);
    expect(monthly(policy.id).map((c) => [c.dueDate, c.amountMinor, c.idempotencyKey])).toEqual([
      ["2027-01-05", 25_000_00, `contribution:${policy.id}:2027-01`],
    ]);
  });

  it("catches up on months missed while the scheduler was not running", async () => {
    const { policy } = await activePolicy();
    now = at("2027-04-02");
    expect(await services().contributions.scheduleUpcoming()).toBe(4);
    expect(monthly(policy.id).map((c) => c.dueDate)).toEqual(["2027-01-05", "2027-02-05", "2027-03-05", "2027-04-05"]);
  });
});

describe("reminders", () => {
  it("reminds the customer once, three days before collection", async () => {
    await activePolicy();
    now = at("2027-01-02");
    const summary = await runDaily();
    expect(summary.remindersSent).toBe(1);
    expect(store.notifications).toEqual([
      expect.objectContaining({
        userId: ada.id,
        type: "contribution.reminder",
        body: expect.stringContaining("5 January 2027"),
      }),
    ]);
    expect((await runDaily()).remindersSent).toBe(0);
  });
});

describe("collection", () => {
  it("collects on the due date exactly once, however often the job runs", async () => {
    const { policy } = await activePolicy();
    now = at("2027-01-05");
    const first = await runDaily();
    await runDaily();
    now = new Date(now.getTime() + 2 * HOUR);
    await runDaily();

    expect(first.jobs.succeeded).toBe(1);
    expect(gateway.charges).toEqual([
      expect.objectContaining({
        idempotencyKey: `contribution:${policy.id}:2027-01:attempt-1`,
        amountMinor: 25_000_00,
      }),
    ]);
    expect(monthly(policy.id)[0]).toMatchObject({ status: "PAID", attemptCount: 1 });
    // Scheduled and collected on the same day: a "due soon" reminder would be pointless.
    expect(store.notifications.map((n) => n.type)).toEqual(["contribution.paid"]);
    expect(store.audit.some((a) => a.action === "contribution.paid" && a.actorId === null)).toBe(true);
  });

  it("retries a declined payment after 1, 3 and 7 days, then marks it missed", async () => {
    const { policy, me } = await activePolicy();
    await services().contributions.changePaymentMethod(me, policy.id, MOCK_TOKENS.declined);

    const day0 = at("2027-01-05");
    const runAt = async (offsetDays: number) => {
      now = new Date(day0.getTime() + offsetDays * DAY);
      await runDaily();
      return monthly(policy.id)[0];
    };

    expect(await runAt(0)).toMatchObject({
      status: "FAILED",
      attemptCount: 1,
      nextAttemptAt: new Date("2027-01-05T23:00:00Z"), // the start of 6 January in Lagos
    });
    expect(await runAt(0.5)).toMatchObject({ attemptCount: 1 }); // not yet due a retry
    expect(await runAt(1)).toMatchObject({ status: "FAILED", attemptCount: 2 });
    expect(await runAt(4)).toMatchObject({ status: "FAILED", attemptCount: 3 });
    expect(await runAt(11)).toMatchObject({ status: "MISSED", attemptCount: 4 });
    expect(await runAt(30)).toMatchObject({ status: "MISSED", attemptCount: 4 });

    expect(gateway.charges.map((c) => c.idempotencyKey.split(":").at(-1))).toEqual([
      "attempt-1",
      "attempt-2",
      "attempt-3",
      "attempt-4",
    ]);
    const types = store.notifications.map((n) => n.type);
    expect(types.filter((t) => t === "contribution.failed")).toHaveLength(3);
    expect(types.filter((t) => t === "contribution.missed")).toHaveLength(1);
  });

  it("lets the customer fix their payment method and pay a failed contribution straight away", async () => {
    const { policy, me } = await activePolicy();
    const { contributions } = services();
    await contributions.changePaymentMethod(me, policy.id, MOCK_TOKENS.declined);
    now = at("2027-01-05");
    await runDaily();
    const [failed] = monthly(policy.id);

    expect((await errorOf(contributions.payNow(me, failed.id))).code).toBe("PAYMENT_FAILED"); // still the bad card
    await contributions.changePaymentMethod(me, policy.id, MOCK_TOKENS.success);
    expect(await contributions.payNow(me, failed.id)).toBe("paid");
    expect(monthly(policy.id)[0]).toMatchObject({ status: "PAID", attemptCount: 3 });

    now = at("2027-01-07");
    await runDaily();
    expect(gateway.charges).toHaveLength(3); // no automatic retry after it was paid
    expect(store.audit.filter((a) => a.action === "policy.payment_method_changed")).toHaveLength(2);
  });

  it("only lets the owner pay, and only what is due", async () => {
    const { policy } = await activePolicy();
    await activePolicy(bayo, "98765432109");
    const other = await signedIn(bayo);
    const me = await signedIn(ada);
    now = at("2027-01-02");
    await services().contributions.scheduleUpcoming();
    const [upcoming] = monthly(policy.id);
    const { contributions } = services();

    expect((await errorOf(contributions.payNow(other, upcoming.id))).code).toBe("NOT_FOUND");
    expect((await errorOf(contributions.payNow(officer, upcoming.id))).code).toBe("FORBIDDEN");
    expect((await errorOf(contributions.payNow(me, upcoming.id))).code).toBe("INVALID_STATE"); // due on the 5th
    expect((await errorOf(contributions.changePaymentMethod(other, policy.id, MOCK_TOKENS.declined))).code).toBe(
      "NOT_FOUND",
    );
    expect(gateway.charges).toHaveLength(0);
  });

  it("resumes a charge whose outcome was lost with the same idempotency key, so it is never paid twice", async () => {
    const { policy } = await activePolicy();
    // The provider takes the money, then the connection drops.
    payments = {
      charge: async (req) => {
        await gateway.charge(req);
        throw new Error("ECONNRESET");
      },
    };
    now = at("2027-01-05");
    const first = await runDaily();
    expect(first.jobs.retrying).toBe(1);
    expect(monthly(policy.id)[0].status).toBe("PROCESSING");

    payments = gateway;
    now = new Date(now.getTime() + 5 * 60 * 1000);
    await runDaily(); // too soon: the first attempt might still be in flight
    expect(monthly(policy.id)[0].status).toBe("PROCESSING");

    now = new Date(now.getTime() + 20 * 60 * 1000);
    await runDaily();
    expect(monthly(policy.id)[0]).toMatchObject({ status: "PAID", attemptCount: 1 });
    expect(gateway.charges).toHaveLength(1);
  });

  it("still recovers when a resumed charge also fails and the next try comes too early", async () => {
    const { policy } = await activePolicy();
    payments = { charge: () => Promise.reject(new Error("provider is down")) };
    now = at("2027-01-05");
    await runDaily();
    now = new Date(now.getTime() + 20 * 60 * 1000);
    await runDaily(); // resumed, still down
    now = new Date(now.getTime() + 10 * 60 * 1000);
    await runDaily(); // too early to take over

    payments = gateway;
    now = at("2027-01-06");
    await runDaily();
    expect(monthly(policy.id)[0]).toMatchObject({ status: "PAID", attemptCount: 1 });
    expect(gateway.charges).toHaveLength(1);
  });

  it("cancels what is left to collect once a policy has ended", async () => {
    const { policy } = await activePolicy();
    now = at("2027-01-02");
    await services().contributions.scheduleUpcoming();
    await inMemoryUnitOfWork(store)((r) =>
      r.policies.changeStatus({
        id: policy.id,
        expectedVersion: store.policies.get(policy.id)!.version,
        from: "ACTIVE_ACCUMULATING",
        to: "TERMINATED",
        reason: "test",
        actorId: null,
      }),
    );
    now = at("2027-01-05");
    await runDaily();
    expect(monthly(policy.id)[0].status).toBe("CANCELLED");
    expect(gateway.charges).toHaveLength(0);
  });
});

describe("daily run", () => {
  it("can be started by an admin, never by a customer or officer, and is audited", async () => {
    await activePolicy();
    const { daily } = services();
    expect((await errorOf(daily.run({ actor: await signedIn(ada), workerId: "w" }))).code).toBe("FORBIDDEN");
    expect((await errorOf(daily.run({ actor: officer, workerId: "w" }))).code).toBe("FORBIDDEN");
    await daily.run({ actor: admin, workerId: "w" });
    expect(store.audit.at(-1)).toMatchObject({ action: "jobs.daily_run_manual", actorId: admin.id });
  });
});

describe("dashboard read model", () => {
  it("values the policy from what was actually collected and previews the first year of income", async () => {
    const { policy, me } = await activePolicy();
    now = at("2027-01-05");
    await runDaily();
    now = at("2027-02-10");
    const reads = createPolicyService({ uow: inMemoryUnitOfWork(store), clock: () => now });

    const detail = await reads.getDetail(me, policy.id);
    expect(detail.outlook?.paidInMinor).toBe(2_000_000_00 + 2 * 25_000_00);
    expect(detail.outlook?.fundValueMinor).toBeGreaterThan(detail.outlook!.paidInMinor);
    expect(detail.paymentMethod).toBe("Test card ending 4242");
    expect(detail.payoutPreview).toHaveLength(12);
    expect(detail.payoutPreview[0]).toEqual({
      date: "2046-01-01",
      amountMinor: detail.outlook!.projectedMonthlyIncomeMinor,
    });
    expect(JSON.stringify(detail)).not.toContain(MOCK_TOKENS.success); // the mandate token stays on the server

    const [summary] = await reads.listMine(me);
    expect(summary.outlook?.fundValueMinor).toBe(detail.outlook?.fundValueMinor);
  });

  it("shows each user only their own notifications", async () => {
    const { me } = await activePolicy();
    now = at("2027-01-05");
    await runDaily();
    const notifications = createNotificationService({ uow: inMemoryUnitOfWork(store), clock: () => now });

    expect((await notifications.recent(me)).unread).toBe(1);
    expect((await notifications.recent(officer)).items).toEqual([]);
    expect(await notifications.markAllRead(officer)).toBe(0);
    expect(await notifications.markAllRead(me)).toBe(1);
    expect((await notifications.recent(me)).unread).toBe(0);
    await expect(notifications.recent(null)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });
});
