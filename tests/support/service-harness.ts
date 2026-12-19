import type { CurrentUser } from "@/server/auth/guards";
import { InMemoryDocumentStorage } from "@/server/documents/document-storage";
import { AppError } from "@/server/errors";
import { createDailyRun } from "@/server/jobs/daily-run";
import { mockKycVerifier } from "@/server/kyc/kyc-verifier";
import { MOCK_TOKENS, MockPaymentGateway } from "@/server/payments/mock-payment-gateway";
import { MOCK_PAYOUT_ACCOUNTS, MockPayoutGateway } from "@/server/payments/mock-payout-gateway";
import type { PaymentGateway } from "@/server/payments/payment-gateway";
import type { PayoutGateway } from "@/server/payments/payout-gateway";
import { InMemoryStore, inMemoryUnitOfWork } from "@/server/repositories/in-memory";
import type { DomainEventType } from "@/server/repositories/event-repository";
import type { PolicyRecord } from "@/server/repositories/policy-repository";
import { createContributionService } from "@/server/services/contribution-service";
import { createDeathService } from "@/server/services/death-service";
import { createOperationsService } from "@/server/services/operations-service";
import { createPayoutService } from "@/server/services/payout-service";
import { createPolicyService } from "@/server/services/policy-service";
import { createProofOfLifeService } from "@/server/services/proof-of-life-service";
import { createPurchaseService } from "@/server/services/purchase-service";

/** 07:00 in Lagos, when the cron runs. */
export const at = (day: string) => new Date(`${day}T06:00:00Z`);

export const officer: CurrentUser = {
  id: "ops-1",
  email: "ops@lifecore.example",
  role: "OPERATIONS_OFFICER",
  customerId: null,
};

export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

/** The whole service layer over in-memory data, with a clock and providers each test controls. */
export class Harness {
  readonly store = new InMemoryStore();
  readonly uow = inMemoryUnitOfWork(this.store);
  readonly charges = new MockPaymentGateway();
  readonly bank = new MockPayoutGateway();
  readonly storage = new InMemoryDocumentStorage();
  now = at("2026-12-13");
  /** Replace these to simulate provider failures. */
  paymentGateway: PaymentGateway = this.charges;
  payoutGateway: PayoutGateway = this.bank;
  private buyers = 0;

  private readonly deps = { uow: this.uow, clock: () => this.now };
  readonly purchase = createPurchaseService({
    ...this.deps,
    features: () => ({ incomeEscalation: false }),
    payments: { charge: (r) => this.paymentGateway.charge(r) },
    kyc: mockKycVerifier,
    hashNin: (nin) => `hash:${nin}`,
    newPolicyNumber: () => `LCA-TEST-${this.store.policies.size + 1}`,
  });
  readonly contributions = createContributionService({
    ...this.deps,
    payments: { charge: (r) => this.paymentGateway.charge(r) },
  });
  readonly payouts = createPayoutService({ ...this.deps, gateway: { send: (r) => this.payoutGateway.send(r) } });
  readonly proofOfLife = createProofOfLifeService({ ...this.deps, storage: this.storage });
  readonly policies = createPolicyService(this.deps);
  readonly deaths = createDeathService(this.deps);
  readonly operations = createOperationsService(this.deps);
  readonly daily = createDailyRun({
    ...this.deps,
    contributions: this.contributions,
    purchase: this.purchase,
    payouts: this.payouts,
    proofOfLife: this.proofOfLife,
  });

  constructor() {
    this.store.clock = () => this.now;
    this.store.rates.push({
      id: "rate-1",
      productCode: "DEFERRED_ANNUITY",
      guaranteedRateBps: 800,
      effectiveFrom: new Date("2026-01-01T00:00:00Z"),
      effectiveTo: null,
    });
  }

  runDaily(day?: string) {
    if (day) this.now = at(day);
    return this.daily.run({ actor: null, workerId: "test" });
  }

  /** A second application from someone who already has a policy. */
  applyAgain(me: CurrentUser) {
    return this.purchase.submitApplication(me, {
      plan: {
        lumpSumMinor: 1_000_000_00,
        monthlyContributionMinor: 0,
        payoutStartDate: "2031-01-01",
        incomeEscalationBps: 0,
        contributionDay: 5,
      },
      beneficiaries: [{ fullName: "Chidi Nwosu", relationship: "Spouse", phone: null, shareBps: 10_000 }],
    });
  }

  /** Reports a death, confirming with the right policy number unless told otherwise. */
  reportDeath(actor: CurrentUser | null, policyId: string, dateOfDeath: string, confirmPolicyNumber?: string) {
    return this.deaths.report(actor, policyId, {
      dateOfDeath,
      confirmPolicyNumber: confirmPolicyNumber ?? this.policy(policyId).policyNumber,
    });
  }

  /** Buys a plan on 13 Dec 2026 with income from 1 Jan 2028: ₦10m, plus an optional monthly amount. */
  async buy(options: { monthlyMinor?: number; account?: string | null } = {}) {
    const n = ++this.buyers;
    const user: CurrentUser = { id: `user-${n}`, email: `c${n}@mail.example`, role: "CUSTOMER", customerId: null };
    this.now = at("2026-12-13");
    await this.uow((r) => r.users.ensure({ id: user.id, email: user.email }));
    const quoted = await this.purchase.submitApplication(user, {
      plan: {
        lumpSumMinor: 10_000_000_00,
        monthlyContributionMinor: options.monthlyMinor ?? 0,
        payoutStartDate: "2028-01-01",
        incomeEscalationBps: 0,
        contributionDay: 5,
      },
      beneficiaries: [{ fullName: "Chidi Nwosu", relationship: "Spouse", phone: null, shareBps: 10_000 }],
      kyc: {
        fullName: `Customer ${n}`,
        dateOfBirth: "1966-03-15",
        phone: "08031234567",
        addressLine: "12 Admiralty Way",
        city: "Lekki",
        state: "Lagos",
        nin: String(12345678900 + n),
      },
    });
    const me: CurrentUser = { ...user, customerId: quoted.customerId };
    await this.purchase.acceptQuote(me, quoted.id);
    await this.purchase.payInitial(me, quoted.id, MOCK_TOKENS.success);
    const account = options.account === undefined ? MOCK_PAYOUT_ACCOUNTS.valid : options.account;
    if (account) await this.payouts.changeAccount(me, quoted.id, account);
    this.store.notifications.length = 0;
    return { me, policyId: quoted.id };
  }

  policy(id: string): PolicyRecord {
    return this.store.policies.get(id)!;
  }
  payoutsOf(policyId: string) {
    return [...this.store.payouts.values()]
      .filter((p) => p.policyId === policyId)
      .sort((a, b) => a.periodStart.localeCompare(b.periodStart));
  }
  checksOf(policyId: string) {
    return [...this.store.checks.values()]
      .filter((c) => c.policyId === policyId)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }
  contributionsOf(policyId: string) {
    return [...this.store.contributions.values()]
      .filter((c) => c.policyId === policyId)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }
  events(type: DomainEventType) {
    return this.store.events.filter((e) => e.type === type);
  }
  notificationTypes() {
    return this.store.notifications.map((n) => n.type);
  }
  audited(action: string) {
    return this.store.audit.filter((a) => a.action === action);
  }
}

export async function errorOf(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("expected an AppError");
}
