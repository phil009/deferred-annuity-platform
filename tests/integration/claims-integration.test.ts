/**
 * The connection to the Claims System, against a real Postgres: senders running at the same time
 * never take the same event, and the policy lookup answers through the real route.
 *
 * The outbox tests make their own events, dated in the year 2000 so they come first, and work
 * inside transactions that are rolled back wherever other events could be touched.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { todayInLagos } from "@/domain/calendar";
import type { CurrentUser } from "@/server/auth/guards";
import { db } from "@/server/db";
import { detailsSchema } from "@/server/integrations/claims/fixtures/claims-details-schema";
import { mockKycVerifier } from "@/server/kyc/kyc-verifier";
import { MockPaymentGateway } from "@/server/payments/mock-payment-gateway";
import { prismaEventRepository } from "@/server/repositories/event-repository";
import { prismaUnitOfWork } from "@/server/repositories/prisma-unit-of-work";
import { createDeathService } from "@/server/services/death-service";
import { createPurchaseService } from "@/server/services/purchase-service";

// The handler runs here outside Next.js, which has no request scope for `connection()` to wait on.
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  connection: async () => {},
}));

const API_SECRET = `it-claims-api-${randomUUID()}`;
// Read when the route first needs it, so set before the route is imported below.
process.env.CLAIMS_API_SECRET = API_SECRET;

const prisma = db();
const ROLLBACK = new Error("rollback");
/** Runs `work` in a transaction that is always rolled back. */
async function inRolledBackTransaction<T>(
  work: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>,
) {
  let result: T | undefined;
  await prisma
    .$transaction(async (tx) => {
      result = await work(tx);
      throw ROLLBACK;
    })
    .catch((e) => {
      if (e !== ROLLBACK) throw e;
    });
  return result as T;
}

describe("the outbox", () => {
  const ids: string[] = [];
  const now = new Date();
  const mine = (events: { id: string }[]) => events.map((e) => e.id).filter((id) => ids.includes(id));

  beforeAll(async () => {
    for (let i = 0; i < 3; i++) {
      const row = await prisma.domainEvent.create({
        data: {
          type: "PaymentSettledAfterTermination",
          aggregateType: "policy",
          aggregateId: randomUUID(),
          payload: { test: true },
          occurredAt: new Date(Date.UTC(2000, 0, 1 + i)),
        },
      });
      ids.push(row.id);
    }
  });
  afterAll(async () => {
    await prisma.domainEvent.deleteMany({ where: { id: { in: ids } } });
  });

  it("gives two senders running at the same time different events", async () => {
    let firstHasClaimed!: () => void;
    const claimed = new Promise<void>((resolve) => (firstHasClaimed = resolve));
    let secondIsDone!: () => void;
    const done = new Promise<void>((resolve) => (secondIsDone = resolve));
    const holdUntil = new Date(now.getTime() + 60_000);

    const [first, second] = await Promise.all([
      inRolledBackTransaction(async (tx) => {
        const events = await prismaEventRepository(tx).claimUndelivered({ now, limit: 2, holdUntil });
        firstHasClaimed();
        await done; // keep the rows locked while the second sender looks
        return events;
      }),
      (async () => {
        await claimed;
        const events = await inRolledBackTransaction((tx) =>
          prismaEventRepository(tx).claimUndelivered({ now, limit: 2, holdUntil }),
        );
        secondIsDone();
        return events;
      })(),
    ]);

    expect(mine(first)).toEqual(ids.slice(0, 2));
    expect(mine(second)).toEqual([ids[2]]);
  });

  it("holds a taken event until the hold runs out, then offers it again", async () => {
    await inRolledBackTransaction(async (tx) => {
      const events = prismaEventRepository(tx);
      const holdUntil = new Date(now.getTime() + 120_000);
      const taken = await events.claimUndelivered({ now, limit: 3, holdUntil });
      expect(mine(taken)).toEqual(ids);
      expect(taken.find((e) => e.id === ids[0])!.attempts).toBe(1);

      expect(mine(await events.claimUndelivered({ now, limit: 3, holdUntil }))).toEqual([]);
      const later = new Date(holdUntil.getTime() + 1);
      const again = await events.claimUndelivered({ now: later, limit: 3, holdUntil: later });
      expect(mine(again)).toEqual(ids);
      expect(again.find((e) => e.id === ids[0])!.attempts).toBe(2);
    });
  });

  it("never offers a delivered or refused event again, and a retry only when it is due", async () => {
    await inRolledBackTransaction(async (tx) => {
      const events = prismaEventRepository(tx);
      const retryAt = new Date(now.getTime() + 300_000);
      await events.markDelivered(ids[0], now);
      await events.markRejected(ids[1], { at: now, error: "The Claims System answered 422" });
      await events.scheduleRetry(ids[2], { retryAt, error: "The Claims System answered 503" });
      const holdUntil = new Date(retryAt.getTime() + 60_000);

      expect(mine(await events.claimUndelivered({ now, limit: 3, holdUntil }))).toEqual([]);
      expect(mine(await events.claimUndelivered({ now: retryAt, limit: 3, holdUntil }))).toEqual([ids[2]]);
    });
  });
});

describe("GET /api/integrations/claims/policies/{policyId}", () => {
  const clock = () => new Date();
  const purchase = createPurchaseService({
    uow: prismaUnitOfWork,
    clock,
    features: () => ({ incomeEscalation: false }),
    payments: new MockPaymentGateway(),
    kyc: mockKycVerifier,
    hashNin: (nin) => `it-${nin}-${randomUUID()}`,
    newPolicyNumber: () => `LCA-IT${randomUUID().slice(0, 8).toUpperCase()}`,
  });
  const deaths = createDeathService({ uow: prismaUnitOfWork, clock });
  const officer: CurrentUser = {
    id: randomUUID(),
    email: `it-officer-${randomUUID()}@test.example`,
    role: "OPERATIONS_OFFICER",
    customerId: null,
  };

  /** A policy bought just now, and whether to report its holder's death. */
  async function policy({ ended }: { ended: boolean }) {
    const userId = randomUUID();
    let user: CurrentUser = { id: userId, email: `it-${userId}@test.example`, role: "CUSTOMER", customerId: null };
    await prisma.user.create({ data: { id: user.id, email: user.email, role: "CUSTOMER" } });
    const today = todayInLagos(clock());
    const quoted = await purchase.submitApplication(user, {
      plan: {
        lumpSumMinor: 5_000_000_00,
        monthlyContributionMinor: 0,
        payoutStartDate: `${Number(today.slice(0, 4)) + 10}-01-01`,
        incomeEscalationBps: 0,
        contributionDay: 1,
      },
      beneficiaries: [
        { fullName: "Bisi Tester", relationship: "Spouse", phone: "08034567890", shareBps: 6_000 },
        { fullName: "Tobi Tester", relationship: "Child", phone: null, shareBps: 4_000 },
      ],
      kyc: {
        fullName: "Lookup Tester",
        dateOfBirth: "1965-05-05",
        phone: "08031234567",
        addressLine: "1 Test Road",
        city: "Ikeja",
        state: "Lagos",
        nin: String(10_000_000_000 + Math.floor(Math.random() * 89_999_999_999)),
      },
    });
    user = { ...user, customerId: quoted.customerId };
    await purchase.acceptQuote(user, quoted.id);
    await purchase.payInitial(user, quoted.id, "tok_mock_success");
    if (ended) {
      const { policyNumber } = await prisma.policy.findUniqueOrThrow({ where: { id: quoted.id } });
      await deaths.report(officer, quoted.id, { dateOfDeath: today, confirmPolicyNumber: policyNumber });
    }
    return quoted.id;
  }

  beforeAll(async () => {
    await prisma.user.create({ data: { id: officer.id, email: officer.email, role: "OPERATIONS_OFFICER" } });
  });

  const call = async (policyId: string, authorization?: string) => {
    const { GET } = await import("@/app/api/integrations/claims/policies/[policyId]/route");
    const request = new Request(`http://127.0.0.1/api/integrations/claims/policies/${policyId}`, {
      headers: authorization ? { authorization } : {},
    });
    return GET(request, { params: Promise.resolve({ policyId }) });
  };

  it("names the people on a policy that has raised a claim", async () => {
    const policyId = await policy({ ended: true });
    const res = await call(policyId, `Bearer ${API_SECRET}`);

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(detailsSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({
      policyId,
      policyholder: { fullName: "Lookup Tester", dateOfBirth: "1965-05-05" },
      beneficiaries: [
        { fullName: "Bisi Tester", relationship: "Spouse" },
        { fullName: "Tobi Tester", relationship: "Child" },
      ],
    });
    expect(JSON.stringify(body)).not.toContain("0803");
    const audit = await prisma.auditLog.findMany({
      where: { action: "claims.policy_details_read", entityId: policyId },
    });
    expect(audit).toHaveLength(1);
  });

  it("refuses a missing or wrong secret", async () => {
    const policyId = await policy({ ended: true });
    expect((await call(policyId)).status).toBe(401);
    expect((await call(policyId, `Bearer ${API_SECRET}x`)).status).toBe(401);
    expect((await call(policyId, API_SECRET)).status).toBe(401);
  });

  it("answers 404 for a policy without a claim, an unknown one, or a malformed id", async () => {
    const policyId = await policy({ ended: false });
    const auth = `Bearer ${API_SECRET}`;
    expect((await call(policyId, auth)).status).toBe(404);
    expect((await call(randomUUID(), auth)).status).toBe(404);
    expect((await call("not-a-uuid", auth)).status).toBe(404);
  });
});
