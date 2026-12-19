import { beforeEach, describe, expect, it } from "vitest";
import type { CurrentUser } from "../auth/guards";
import { AppError } from "../errors";
import { mockKycVerifier } from "../kyc/kyc-verifier";
import { MOCK_TOKENS, MockPaymentGateway } from "../payments/mock-payment-gateway";
import type { ChargeRequest, ChargeResult, PaymentGateway } from "../payments/payment-gateway";
import { InMemoryStore, inMemoryUnitOfWork } from "../repositories/in-memory";
import { createPolicyService } from "./policy-service";
import {
  MAX_OPEN_APPLICATIONS,
  STALE_PROCESSING_MS,
  createPurchaseService,
  type ApplicationInput,
  type PurchaseDeps,
} from "./purchase-service";

const NOW = new Date("2026-12-13T10:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

const ada: CurrentUser = { id: "user-ada", email: "ada@mail.example", role: "CUSTOMER", customerId: null };
const bayo: CurrentUser = { id: "user-bayo", email: "bayo@mail.example", role: "CUSTOMER", customerId: null };
const officer: CurrentUser = {
  id: "ops-1",
  email: "ops@lifecore.example",
  role: "OPERATIONS_OFFICER",
  customerId: null,
};

const application: ApplicationInput = {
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
    nin: "12345678901",
  },
};

let store: InMemoryStore;
let gateway: MockPaymentGateway;
let now: Date;
let deps: PurchaseDeps;
let service: ReturnType<typeof createPurchaseService>;

function build(overrides: Partial<PurchaseDeps> = {}) {
  deps = {
    uow: inMemoryUnitOfWork(store),
    clock: () => now,
    features: () => ({ incomeEscalation: false }),
    payments: gateway,
    kyc: mockKycVerifier,
    // An opaque fake: like the real HMAC, its output does not contain the NIN.
    hashNin: (nin) => `hash:${[...nin].reverse().join("")}`,
    newPolicyNumber: (() => {
      let n = 0;
      return () => `LCA-TEST-${String(++n).padStart(4, "0")}`;
    })(),
    ...overrides,
  };
  service = createPurchaseService(deps);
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
  for (const u of [ada, bayo, officer]) store.users.set(u.id, { ...u, createdAt: NOW });
  gateway = new MockPaymentGateway();
  now = NOW;
  build();
});

/** The session's view of the user after KYC created their customer profile. */
async function signedIn(user: CurrentUser): Promise<CurrentUser> {
  const record = await inMemoryUnitOfWork(store)((r) => r.users.findById(user.id));
  return { ...user, customerId: record!.customerId };
}

async function errorOf(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("expected an AppError");
}

async function activePolicy(user = ada) {
  const policy = await service.submitApplication(user, application);
  const me = await signedIn(user);
  await service.acceptQuote(me, policy.id);
  return { policy, me };
}

describe("submitApplication", () => {
  it("verifies identity, prices on the server and creates a Quoted policy with a full audit trail", async () => {
    const policy = await service.submitApplication(ada, application);

    expect(policy.status).toBe("QUOTED");
    expect(policy.guaranteedRateBps).toBe(800);
    expect(policy.quote?.projectedMonthlyIncomeMinor).toBeGreaterThan(0);
    expect(policy.quote?.expiresAt).toEqual(new Date(NOW.getTime() + 30 * DAY));
    expect(policy.beneficiaries).toHaveLength(1);

    const [customer] = store.customers.values();
    expect(customer).toMatchObject({
      userId: ada.id,
      kycStatus: "VERIFIED",
      ninLast4: "8901",
      ninHash: "hash:10987654321",
    });
    expect(Object.values(customer)).not.toContain("12345678901"); // the NIN itself is never stored
    expect(JSON.stringify(customer)).not.toContain("12345678901");

    expect(store.statusHistory).toMatchObject([
      { policyId: policy.id, from: null, to: "QUOTED", reason: "Application submitted", actorId: ada.id },
    ]);
    expect(store.audit.map((a) => a.action)).toEqual(["customer.kyc_verified", "policy.quoted"]);
    expect(JSON.stringify(store.audit)).not.toMatch(/Adaeze|12345678901|08031234567/);
  });

  it("reuses the verified profile on later applications and ignores re-sent KYC", async () => {
    await service.submitApplication(ada, application);
    const me = await signedIn(ada);
    await service.submitApplication(me, { ...application, kyc: { ...application.kyc!, fullName: "Someone Else" } });
    expect(store.customers.size).toBe(1);
    expect([...store.customers.values()][0].fullName).toBe("Adaeze Nwosu");
  });

  it("requires identity details the first time", async () => {
    const e = await errorOf(service.submitApplication(ada, { ...application, kyc: undefined }));
    expect(e.code).toBe("VALIDATION");
  });

  it("refuses a NIN already used by another customer", async () => {
    await service.submitApplication(ada, application);
    const e = await errorOf(service.submitApplication(bayo, application));
    expect(e.code).toBe("CONFLICT");
    expect(store.customers.size).toBe(1);
  });

  it("refuses an identity the KYC provider cannot verify, and records the attempt", async () => {
    const e = await errorOf(
      service.submitApplication(ada, { ...application, kyc: { ...application.kyc!, nin: "00000123456" } }),
    );
    expect(e.code).toBe("VALIDATION");
    expect(store.customers.size).toBe(0);
    expect(store.policies.size).toBe(0);
    expect(store.audit.map((a) => a.action)).toEqual(["customer.kyc_rejected"]);
  });

  it("prices with the verified date of birth and reports product-rule failures per field", async () => {
    const e = await errorOf(
      service.submitApplication(ada, { ...application, plan: { ...application.plan, payoutStartDate: "2027-06-01" } }),
    );
    expect(e.code).toBe("VALIDATION");
    expect(e.details?.fieldErrors).toEqual({
      payoutStartMonth: ["Income can start no sooner than 12 months from today."],
    });
    // Nothing half-saved: the profile created in the same transaction was rolled back.
    expect(store.customers.size).toBe(0);
  });

  it("only offers a rising income when the feature flag is on", async () => {
    const rising = { ...application, plan: { ...application.plan, incomeEscalationBps: 300 } };
    expect((await errorOf(service.submitApplication(ada, rising))).code).toBe("VALIDATION");

    build({ features: () => ({ incomeEscalation: true }) });
    expect((await service.submitApplication(ada, rising)).incomeEscalationBps).toBe(300);
  });

  it("refuses staff and anonymous callers", async () => {
    expect((await errorOf(service.submitApplication(officer, application))).code).toBe("FORBIDDEN");
    expect((await errorOf(service.submitApplication(null, application))).code).toBe("UNAUTHENTICATED");
  });

  it(`caps unfinished applications at ${MAX_OPEN_APPLICATIONS}`, async () => {
    await service.submitApplication(ada, application);
    const me = await signedIn(ada);
    for (let i = 1; i < MAX_OPEN_APPLICATIONS; i++) await service.submitApplication(me, application);
    expect((await errorOf(service.submitApplication(me, application))).code).toBe("INVALID_STATE");
  });

  it("fails cleanly when no guaranteed rate is configured", async () => {
    store.rates = [];
    expect((await errorOf(service.submitApplication(ada, application))).code).toBe("UNAVAILABLE");
  });
});

describe("acceptQuote", () => {
  it("moves the policy to Pending Payment and schedules the first contributions", async () => {
    const policy = await service.submitApplication(ada, application);
    const me = await signedIn(ada);
    const accepted = await service.acceptQuote(me, policy.id);

    expect(accepted.status).toBe("PENDING_PAYMENT");
    const contributions = [...store.contributions.values()];
    expect(contributions.map((c) => [c.type, c.amountMinor, c.dueDate, c.status, c.idempotencyKey])).toEqual([
      ["LUMP_SUM", 2_000_000_00, "2026-12-13", "SCHEDULED", `contribution:${policy.id}:initial`],
      ["MONTHLY", 25_000_00, "2026-12-13", "SCHEDULED", `contribution:${policy.id}:2026-12`],
    ]);
    expect(store.statusHistory.at(-1)).toMatchObject({ from: "QUOTED", to: "PENDING_PAYMENT" });
    expect(store.audit.at(-1)?.action).toBe("policy.quote_accepted");
  });

  it("is harmless when clicked twice", async () => {
    const policy = await service.submitApplication(ada, application);
    const me = await signedIn(ada);
    await service.acceptQuote(me, policy.id);
    await service.acceptQuote(me, policy.id);
    expect(store.contributions.size).toBe(2);
  });

  it("refuses an expired quote", async () => {
    const policy = await service.submitApplication(ada, application);
    const me = await signedIn(ada);
    now = new Date(NOW.getTime() + 31 * DAY);
    expect((await errorOf(service.acceptQuote(me, policy.id))).code).toBe("INVALID_STATE");
  });

  it("hides other customers' policies as NOT_FOUND", async () => {
    const policy = await service.submitApplication(ada, application);
    await service.submitApplication(bayo, { ...application, kyc: { ...application.kyc!, nin: "98765432109" } });
    const otherCustomer = await signedIn(bayo);
    expect((await errorOf(service.acceptQuote(otherCustomer, policy.id))).code).toBe("NOT_FOUND");
    expect((await errorOf(service.acceptQuote(otherCustomer, "no-such-id"))).code).toBe("NOT_FOUND");
  });
});

describe("payInitial", () => {
  it("collects the first payment once and activates the policy", async () => {
    const { policy, me } = await activePolicy();
    const active = await service.payInitial(me, policy.id, MOCK_TOKENS.success);

    expect(active.status).toBe("ACTIVE_ACCUMULATING");
    expect(active.activatedAt).toEqual(NOW);
    expect(gateway.charges).toEqual([
      expect.objectContaining({ idempotencyKey: `payment:${policy.id}:initial:1`, amountMinor: 2_025_000_00 }),
    ]);
    expect([...store.contributions.values()].every((c) => c.status === "PAID" && c.providerReference)).toBe(true);
    expect(store.audit.slice(-2).map((a) => a.action)).toEqual(["payment.succeeded", "policy.activated"]);
    expect(store.notifications).toEqual([
      expect.objectContaining({
        userId: ada.id,
        type: "policy.activated",
        body: expect.stringContaining("₦2,025,000.00"),
      }),
    ]);
  });

  it("never charges twice when the customer pays again", async () => {
    const { policy, me } = await activePolicy();
    await service.payInitial(me, policy.id, MOCK_TOKENS.success);
    const again = await service.payInitial(me, policy.id, MOCK_TOKENS.success);
    expect(again.status).toBe("ACTIVE_ACCUMULATING");
    expect(gateway.charges).toHaveLength(1);
  });

  it("never charges twice for two simultaneous requests (double-click, two tabs)", async () => {
    // A slow provider: both requests are in flight before either finishes.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow: PaymentGateway = {
      charge: async (req: ChargeRequest): Promise<ChargeResult> => {
        await gate;
        return gateway.charge(req);
      },
    };
    build({ payments: slow });
    const { policy, me } = await activePolicy();

    const first = service.payInitial(me, policy.id, MOCK_TOKENS.success);
    const second = service.payInitial(me, policy.id, MOCK_TOKENS.success);
    const secondError = errorOf(second);
    release();

    expect((await first).status).toBe("ACTIVE_ACCUMULATING");
    expect((await secondError).code).toBe("CONFLICT");
    expect(gateway.charges).toHaveLength(1);
  });

  it("keeps the policy pending after a decline and lets the customer retry with a new attempt key", async () => {
    const { policy, me } = await activePolicy();

    const declined = await errorOf(service.payInitial(me, policy.id, MOCK_TOKENS.declined));
    expect(declined.code).toBe("PAYMENT_FAILED");
    expect(store.policies.get(policy.id)?.status).toBe("PENDING_PAYMENT");
    expect([...store.contributions.values()].map((c) => [c.status, c.failureReason])).toEqual([
      ["FAILED", "Insufficient funds"],
      ["FAILED", "Insufficient funds"],
    ]);
    expect(store.audit.at(-1)?.action).toBe("payment.declined");

    const active = await service.payInitial(me, policy.id, MOCK_TOKENS.success);
    expect(active.status).toBe("ACTIVE_ACCUMULATING");
    expect(gateway.charges.map((c) => c.idempotencyKey)).toEqual([
      `payment:${policy.id}:initial:1`,
      `payment:${policy.id}:initial:2`,
    ]);
  });

  it("treats a provider timeout as an unknown outcome, not a failure, and never pays twice", async () => {
    // The provider takes the money but the response is lost on the way back.
    const lossy: PaymentGateway = {
      charge: async (req) => {
        await gateway.charge(req);
        throw new Error("ETIMEDOUT");
      },
    };
    build({ payments: lossy });
    const { policy, me } = await activePolicy();

    const e = await errorOf(service.payInitial(me, policy.id, MOCK_TOKENS.success));
    expect(e.code).toBe("UNAVAILABLE");
    expect(e.message).toMatch(/do not pay again/);
    // Still in flight: the customer cannot start a second charge with a new key.
    expect([...store.contributions.values()].every((c) => c.status === "PROCESSING")).toBe(true);
    expect((await errorOf(service.payInitial(me, policy.id, MOCK_TOKENS.success))).code).toBe("CONFLICT");
    expect(store.audit.at(-1)?.action).toBe("payment.outcome_unknown");

    // Reconciliation waits until the attempt is clearly abandoned…
    build({ payments: gateway });
    expect(await service.reconcileInitialPayment(policy.id)).toBeNull();

    // …then repeats the same request: the provider replays the original success.
    now = new Date(NOW.getTime() + STALE_PROCESSING_MS + 1);
    store.clock = () => now;
    const active = await service.reconcileInitialPayment(policy.id);
    expect(active?.status).toBe("ACTIVE_ACCUMULATING");
    expect(gateway.charges).toHaveLength(1);
    expect(store.audit.slice(-2).map((a) => [a.action, a.actorId])).toEqual([
      ["payment.succeeded", null],
      ["policy.activated", null],
    ]);
    expect(store.notifications.at(-1)?.userId).toBe(ada.id);
  });

  it("reconciliation does nothing for a policy that is not stuck", async () => {
    const { policy } = await activePolicy();
    expect(await service.reconcileInitialPayment(policy.id)).toBeNull();
    expect(gateway.charges).toHaveLength(0);
  });

  it("refuses to take payment before the quote is accepted", async () => {
    const policy = await service.submitApplication(ada, application);
    const me = await signedIn(ada);
    expect((await errorOf(service.payInitial(me, policy.id, MOCK_TOKENS.success))).code).toBe("INVALID_STATE");
    expect(gateway.charges).toHaveLength(0);
  });

  it("refuses to let another customer pay for, or see, the policy", async () => {
    const { policy } = await activePolicy();
    await service.submitApplication(bayo, { ...application, kyc: { ...application.kyc!, nin: "98765432109" } });
    const other = await signedIn(bayo);
    expect((await errorOf(service.payInitial(other, policy.id, MOCK_TOKENS.success))).code).toBe("NOT_FOUND");
    expect(gateway.charges).toHaveLength(0);
  });
});

describe("policy reads", () => {
  it("lets the owner and staff read a policy, and hides it from other customers", async () => {
    const reads = createPolicyService({ uow: inMemoryUnitOfWork(store), clock: () => now });
    const { policy, me } = await activePolicy();
    await service.submitApplication(bayo, { ...application, kyc: { ...application.kyc!, nin: "98765432109" } });
    const other = await signedIn(bayo);

    expect((await reads.getDetail(me, policy.id)).policy.id).toBe(policy.id);
    expect((await reads.getDetail(officer, policy.id)).contributions).toHaveLength(2);
    expect((await errorOf(reads.getDetail(other, policy.id))).code).toBe("NOT_FOUND");
    expect((await errorOf(reads.getDetail(null, policy.id))).code).toBe("UNAUTHENTICATED");

    expect((await reads.listMine(me)).map((p) => [p.policy.id, p.outlook])).toEqual([[policy.id, null]]); // not paid yet
    expect(await reads.listMine(ada)).toEqual([]); // no profile id on this session yet
  });
});
