import { beforeEach, describe, expect, it } from "vitest";
import { at, errorOf, Harness, officer, PNG } from "../../../tests/support/service-harness";
import type { CurrentUser } from "../auth/guards";
import { createDeathService } from "./death-service";
import { MOCK_PAYOUT_ACCOUNTS, MOCK_TOKENS } from "../payments/mock-tokens";

let h: Harness;

beforeEach(() => {
  h = new Harness();
});

/** Income from 1 Jan 2028, paid for January to April. */
async function receivingIncome() {
  const ctx = await h.buy();
  for (let m = 1; m <= 4; m++) await h.runDaily(`2028-0${m}-01`);
  expect(h.bank.transfers).toHaveLength(4);
  return { ...ctx, monthly: h.store.payoutSchedules.get(ctx.policyId)!.monthlyAmountMinor };
}

const applyAgain = (me: CurrentUser) => h.applyAgain(me);

describe("reporting a death", () => {
  it("ends the policy, records who reported it, and raises one claim", async () => {
    const { policyId, monthly } = await receivingIncome();
    h.now = at("2028-04-20");
    await h.reportDeath(officer, policyId, "2028-03-10");

    expect(h.policy(policyId)).toMatchObject({
      status: "TERMINATED",
      terminationReason: "DEATH",
      dateOfDeath: "2028-03-10",
      terminatedAt: h.now,
    });
    expect(h.store.statusHistory.at(-1)).toMatchObject({
      from: "PAYOUT_ACTIVE",
      to: "TERMINATED",
      actorId: officer.id,
    });
    expect(h.audited("policy.terminated")).toMatchObject([{ actorId: officer.id, entityId: policyId }]);
    expect(h.events("ClaimRaised")).toMatchObject([
      {
        policyId,
        publishedAt: null,
        payload: {
          dateOfDeath: "2028-03-10",
          phase: "INCOME",
          incomePaidMinor: 4 * monthly,
          incomeOwedMinor: 0,
          incomeOverpaidMinor: monthly, // April
          paymentsInFlight: 0,
        },
      },
    ]);
  });

  it("never pays another month, and cancels one that was waiting to be retried", async () => {
    const { me, policyId, monthly } = await receivingIncome();
    await h.payouts.changeAccount(me, policyId, MOCK_PAYOUT_ACCOUNTS.closed);
    await h.runDaily("2028-05-01"); // May fails and waits for tomorrow
    await h.reportDeath(officer, policyId, "2028-05-01");
    expect(h.payoutsOf(policyId).at(-1)).toMatchObject({ periodStart: "2028-05-01", status: "CANCELLED" });
    // They lived to see 1 May, so that month belongs to the estate.
    expect(h.events("ClaimRaised")[0].payload).toMatchObject({ incomeOwedMinor: monthly, incomeOverpaidMinor: 0 });

    await h.runDaily("2028-05-02");
    await h.runDaily("2028-06-01");
    expect(h.bank.transfers).toHaveLength(4);
  });

  it("while saving: values the fund at the date of death and stops collecting", async () => {
    const { policyId } = await h.buy({ monthlyMinor: 50_000_00 });
    await h.runDaily("2027-01-03"); // schedules the contribution due on the 5th
    const charged = h.charges.charges.length;
    await h.reportDeath(officer, policyId, "2027-01-02");

    const { payload } = h.events("ClaimRaised")[0];
    expect(payload).toMatchObject({ phase: "SAVING", contributionsMinor: 10_050_000_00, incomeOwedMinor: 0 });
    expect(payload.fundValueMinor).toBeGreaterThanOrEqual(10_050_000_00);
    expect(h.contributionsOf(policyId).at(-1)!.status).toBe("CANCELLED");
    for (const day of ["2027-01-05", "2027-02-05", "2028-01-01"]) await h.runDaily(day);
    expect(h.charges.charges).toHaveLength(charged);
    expect(h.store.payoutSchedules.size).toBe(0);
  });

  it("sends the Claims System no names or contact details, only ids and figures", async () => {
    const { policyId } = await receivingIncome();
    await h.reportDeath(officer, policyId, "2028-04-01");
    const json = JSON.stringify(h.events("ClaimRaised"));
    expect(json).not.toMatch(/Chidi|Customer 1|@mail|0803/);
    expect(h.events("ClaimRaised")[0].payload.beneficiaries).toEqual([
      { id: h.policy(policyId).beneficiaries[0].id, shareBps: 10_000 },
    ]);
    // The audit log can never be corrected, so it does not hold the date of death either.
    expect(JSON.stringify(h.audited("policy.terminated")[0].metadata)).not.toContain("2028-04-01");
  });

  it("ends every policy the person held, but raises claims only where money was paid in", async () => {
    const { me, policyId } = await receivingIncome();
    const second = await applyAgain(me);
    await h.purchase.acceptQuote(me, second.id);
    await h.purchase.payInitial(me, second.id, MOCK_TOKENS.success);
    const unpaid = await applyAgain(me);
    const { policyId: someoneElse } = await h.buy();

    h.now = at("2028-04-20");
    const result = await h.reportDeath(officer, policyId, "2028-04-15");
    expect(result).toEqual({ policiesEnded: 3, claimsRaised: 2 });
    for (const id of [policyId, second.id, unpaid.id]) expect(h.policy(id).status).toBe("TERMINATED");
    expect(
      h
        .events("ClaimRaised")
        .map((e) => e.policyId)
        .sort(),
    ).toEqual([policyId, second.id].sort());
    expect(h.policy(someoneElse).status).toBe("ACTIVE_ACCUMULATING");
  });

  it("tells the account holder once, in case the report is wrong", async () => {
    const { me, policyId } = await receivingIncome();
    h.store.notifications.length = 0;
    await h.reportDeath(officer, policyId, "2028-04-01");
    expect(h.store.notifications).toMatchObject([{ userId: me.id, type: "policy.terminated" }]);
  });

  it("lets nobody apply in that person's name afterwards", async () => {
    const { me, policyId } = await receivingIncome();
    await h.reportDeath(officer, policyId, "2028-04-01");
    expect((await errorOf(applyAgain(me))).code).toBe("INVALID_STATE");
  });

  it("takes evidence for an ended policy out of the review queue", async () => {
    const { me, policyId } = await receivingIncome();
    await h.runDaily("2028-06-01");
    const checkId = h.checksOf(policyId)[0].id;
    await h.proofOfLife.submit(me, checkId, { type: "SELFIE", bytes: PNG });
    await h.reportDeath(officer, policyId, "2028-05-20");
    expect(await h.proofOfLife.reviewQueue(officer)).toEqual([]);
    expect((await errorOf(h.proofOfLife.approve(officer, checkId))).code).toBe("INVALID_STATE");
  });
});

describe("who and what is refused", () => {
  it("is for staff, and never for a policy of your own", async () => {
    const { me, policyId } = await receivingIncome();
    expect((await errorOf(h.reportDeath(null, policyId, "2028-04-01"))).code).toBe("UNAUTHENTICATED");
    expect((await errorOf(h.reportDeath(me, policyId, "2028-04-01"))).code).toBe("FORBIDDEN");
    const promoted: CurrentUser = { ...me, role: "OPERATIONS_OFFICER" };
    expect((await errorOf(h.reportDeath(promoted, policyId, "2028-04-01"))).code).toBe("FORBIDDEN");
    expect(h.policy(policyId).status).toBe("PAYOUT_ACTIVE");
  });

  it("refuses impossible dates", async () => {
    const { policyId } = await receivingIncome();
    h.now = at("2028-04-20");
    for (const date of ["2028-04-21", "1960-01-01", "2028-02-30", ""]) {
      const e = await errorOf(h.reportDeath(officer, policyId, date));
      expect(e.details?.fieldErrors).toHaveProperty("dateOfDeath");
    }
    await h.reportDeath(officer, policyId, "2028-04-20"); // today is possible
  });

  it("needs the policy number typed in, because it cannot be undone", async () => {
    const { policyId } = await receivingIncome();
    const e = await errorOf(h.reportDeath(officer, policyId, "2028-04-01", "LCA-WRONG"));
    expect(e.details?.fieldErrors).toHaveProperty("confirmPolicyNumber");
    expect(h.store.events).toEqual([]);
    const typed = ` ${h.policy(policyId).policyNumber.toLowerCase()} `;
    await h.reportDeath(officer, policyId, "2028-04-01", typed);
  });

  it("cannot be reported twice", async () => {
    const { policyId } = await receivingIncome();
    await h.reportDeath(officer, policyId, "2028-04-01");
    expect((await errorOf(h.reportDeath(officer, policyId, "2028-03-01"))).code).toBe("INVALID_STATE");
    expect(h.events("ClaimRaised")).toHaveLength(1);
    expect(h.policy(policyId).dateOfDeath).toBe("2028-04-01");
  });

  it("refuses a report that another one overtook, and does not notify again", async () => {
    const { policyId } = await receivingIncome();
    // This officer read the policy a moment before the first report ended it.
    const asItWas = structuredClone(h.policy(policyId));
    await h.reportDeath(officer, policyId, "2028-04-01");
    const notified = h.store.notifications.length;
    const overtaken = createDeathService({
      clock: () => h.now,
      uow: (work) => h.uow((r) => work({ ...r, policies: { ...r.policies, findById: async () => asItWas } })),
    });
    const report = { dateOfDeath: "2028-04-01", confirmPolicyNumber: asItWas.policyNumber };
    expect((await errorOf(overtaken.report(officer, policyId, report))).code).toBe("CONFLICT");
    expect(h.store.notifications).toHaveLength(notified);
  });
});

describe("a payment in flight when the death is reported", () => {
  it("income: is counted as unsettled, then its result is passed on", async () => {
    const { policyId, monthly } = await receivingIncome();
    h.store.notifications.length = 0;
    h.payoutGateway = {
      send: async (request) => {
        // The report lands while the bank is still working on May.
        await h.reportDeath(officer, policyId, "2028-04-15");
        return h.bank.send(request);
      },
    };
    await h.runDaily("2028-05-01");

    expect(h.events("ClaimRaised")[0].payload).toMatchObject({ paymentsInFlight: 1, incomeOverpaidMinor: 0 });
    expect(h.payoutsOf(policyId).at(-1)).toMatchObject({ periodStart: "2028-05-01", status: "PAID" });
    expect(h.events("PaymentSettledAfterTermination")).toMatchObject([
      { policyId, payload: { kind: "payout", outcome: "paid", amountMinor: monthly, periodStart: "2028-05-01" } },
    ]);
    expect(h.notificationTypes()).not.toContain("payout.paid");
  });

  it("income: if it fails, it is closed rather than retried", async () => {
    const { policyId } = await receivingIncome();
    h.payoutGateway = {
      send: async () => {
        await h.reportDeath(officer, policyId, "2028-04-15");
        return { status: "failed", reason: "Account closed" };
      },
    };
    await h.runDaily("2028-05-01");
    expect(h.payoutsOf(policyId).at(-1)!.status).toBe("CANCELLED");
    expect(h.events("PaymentSettledAfterTermination")).toMatchObject([{ payload: { outcome: "failed" } }]);
  });

  it("contribution: a lost answer is still resolved after the policy has ended", async () => {
    const { policyId } = await h.buy({ monthlyMinor: 50_000_00 });
    h.paymentGateway = {
      charge: async (request) => {
        await h.charges.charge(request); // taken, but the answer is lost
        throw new Error("timeout");
      },
    };
    await h.runDaily("2027-01-05");
    await h.reportDeath(officer, policyId, "2027-01-04");
    expect(h.events("ClaimRaised")[0].payload).toMatchObject({ paymentsInFlight: 1 });
    const charged = h.charges.charges.length;

    h.paymentGateway = h.charges;
    await h.runDaily("2027-01-06");
    expect(h.charges.charges).toHaveLength(charged); // replayed, not charged again
    expect(h.contributionsOf(policyId).at(-1)!.status).toBe("PAID");
    expect(h.events("PaymentSettledAfterTermination")).toMatchObject([
      { payload: { kind: "contribution", outcome: "paid", amountMinor: 50_000_00 } },
    ]);
  });

  it("first payment: is recorded, and does not bring the policy back to life", async () => {
    const { me, policyId } = await h.buy();
    const second = await applyAgain(me);
    await h.purchase.acceptQuote(me, second.id);
    h.paymentGateway = {
      charge: async (request) => {
        await h.reportDeath(officer, policyId, "2026-12-13");
        return h.charges.charge(request);
      },
    };
    await h.purchase.payInitial(me, second.id, MOCK_TOKENS.success);

    expect(h.policy(second.id)).toMatchObject({ status: "TERMINATED", activatedAt: null });
    expect(h.contributionsOf(second.id)[0].status).toBe("PAID");
    expect(h.events("ClaimRaised").map((e) => e.policyId)).toContain(second.id);
    expect(h.events("PaymentSettledAfterTermination")).toMatchObject([{ policyId: second.id }]);
  });

  it("first payment: a lost answer is resolved later too", async () => {
    const { me, policyId } = await h.buy();
    const second = await applyAgain(me);
    await h.purchase.acceptQuote(me, second.id);
    h.paymentGateway = {
      charge: async (request) => {
        await h.charges.charge(request);
        throw new Error("timeout");
      },
    };
    expect((await errorOf(h.purchase.payInitial(me, second.id, MOCK_TOKENS.success))).code).toBe("UNAVAILABLE");
    await h.reportDeath(officer, policyId, "2026-12-13");
    const charged = h.charges.charges.length;

    h.paymentGateway = h.charges;
    await h.runDaily("2026-12-14");
    expect(h.charges.charges).toHaveLength(charged);
    expect(h.contributionsOf(second.id)[0].status).toBe("PAID");
    expect(h.policy(second.id).status).toBe("TERMINATED");
  });
});
