import { beforeEach, describe, expect, it } from "vitest";
import { ILLUSTRATIVE_MAKEHAM } from "@/domain/annuity/mortality";
import { incomeAtPayoutStart } from "@/domain/annuity/outlook";
import { MOCK_PAYOUT_ACCOUNTS } from "../payments/mock-payout-gateway";
import { at, errorOf, Harness, officer } from "../../../tests/support/service-harness";
import { policiesByStatus } from "./batch";

const MINUTE = 60 * 1000;
let h: Harness;

beforeEach(() => {
  h = new Harness();
});

describe("starting income", () => {
  it("does nothing before the payout start date", async () => {
    const { policyId } = await h.buy();
    await h.runDaily("2027-12-31");
    expect(h.policy(policyId).status).toBe("ACTIVE_ACCUMULATING");
    expect(h.bank.transfers).toHaveLength(0);
  });

  it("fixes the income for life and pays the first month, in the same run", async () => {
    const { policyId } = await h.buy();
    await h.runDaily("2028-01-01");

    const expected = incomeAtPayoutStart(
      {
        activatedOn: "2026-12-13",
        lumpSumMinor: 10_000_000_00,
        monthlyContributionMinor: 0,
        contributionDay: 5,
        guaranteedRateBps: 800,
        incomeEscalationBps: 0,
        payoutStartDate: "2028-01-01",
        dateOfBirth: "1966-03-15",
      },
      [{ paidOn: "2026-12-13", amountMinor: 10_000_000_00 }],
      ILLUSTRATIVE_MAKEHAM,
    );
    expect(h.policy(policyId).status).toBe("PAYOUT_ACTIVE");
    expect(h.store.payoutSchedules.get(policyId)).toEqual({
      policyId,
      fundAtPayoutStartMinor: expected.fundMinor,
      monthlyAmountMinor: expected.monthlyIncomeMinor,
      incomeEscalationBps: 0,
      firstPaymentDate: "2028-01-01",
      mortalityTable: ILLUSTRATIVE_MAKEHAM.name,
    });
    expect(h.payoutsOf(policyId)).toEqual([
      expect.objectContaining({
        periodStart: "2028-01-01",
        amountMinor: expected.monthlyIncomeMinor,
        status: "PAID",
        idempotencyKey: `payout:${policyId}:2028-01`,
      }),
    ]);
    expect(h.store.statusHistory.at(-1)).toMatchObject({ from: "ACTIVE_ACCUMULATING", to: "PAYOUT_ACTIVE" });
    expect(h.notificationTypes()).toEqual(["payout.started", "payout.paid"]);
    expect(h.audited("policy.payout_started")).toHaveLength(1);
    expect(h.audited("payout.paid")).toHaveLength(1);
  });

  it("cancels contributions that were never collected", async () => {
    const { me, policyId } = await h.buy({ monthlyMinor: 50_000_00 });
    for (let month = 1; month <= 11; month++) await h.runDaily(`2027-${String(month).padStart(2, "0")}-05`);
    await h.contributions.changePaymentMethod(me, policyId, "tok_mock_insufficient_funds");
    const failing = [...h.store.contributions.values()].find((c) => c.dueDate === "2027-11-05")!;
    h.store.contributions.set(failing.id, {
      ...failing,
      status: "FAILED",
      paidAt: null,
      nextAttemptAt: at("2028-01-09"),
    });

    await h.runDaily("2028-01-01");
    expect(h.store.contributions.get(failing.id)!.status).toBe("CANCELLED");
    expect(h.policy(policyId).status).toBe("PAYOUT_ACTIVE");
  });

  it("waits while a contribution's outcome is unknown, because the fund is not final yet", async () => {
    const { policyId } = await h.buy({ monthlyMinor: 50_000_00 });
    await h.runDaily("2027-01-05");
    const c = [...h.store.contributions.values()].find((x) => x.dueDate === "2027-01-05")!;
    h.store.contributions.set(c.id, { ...c, status: "PROCESSING", paidAt: null, updatedAt: at("2028-01-01") });

    await h.runDaily("2028-01-01");
    expect(h.policy(policyId).status).toBe("ACTIVE_ACCUMULATING");
    expect(h.store.payoutSchedules.size).toBe(0);

    await h.runDaily("2028-01-02"); // reconciled in this run
    await h.runDaily("2028-01-03");
    expect(h.policy(policyId).status).toBe("PAYOUT_ACTIVE");
    expect(h.payoutsOf(policyId)[0]).toMatchObject({ periodStart: "2028-01-01", status: "PAID" });
  });
});

describe("monthly payments", () => {
  it("never pays twice, however often the job runs", async () => {
    const { policyId } = await h.buy();
    await h.runDaily("2028-01-01");
    await h.runDaily();
    h.now = new Date(h.now.getTime() + 3 * 60 * MINUTE);
    await h.runDaily();
    await h.runDaily("2028-01-02");
    const [payout] = h.payoutsOf(policyId);
    expect(await h.payouts.pay(payout.id)).toBe("skipped"); // even asked for directly

    expect(h.payoutsOf(policyId)).toHaveLength(1);
    expect(h.bank.transfers).toHaveLength(1);
  });

  it("pays each month once, with its own key", async () => {
    const { policyId } = await h.buy();
    for (const day of ["2028-01-01", "2028-01-15", "2028-02-01", "2028-03-01"]) await h.runDaily(day);
    expect(h.bank.transfers.map((t) => t.idempotencyKey)).toEqual([
      `payout:${policyId}:2028-01:attempt-1`,
      `payout:${policyId}:2028-02:attempt-1`,
      `payout:${policyId}:2028-03:attempt-1`,
    ]);
  });

  it("catches up every month owed if the job did not run for a while", async () => {
    const { policyId } = await h.buy();
    await h.runDaily("2028-04-02");
    expect(h.payoutsOf(policyId).map((p) => [p.periodStart, p.status])).toEqual([
      ["2028-01-01", "PAID"],
      ["2028-02-01", "PAID"],
      ["2028-03-01", "PAID"],
      ["2028-04-01", "PAID"],
    ]);
    expect(h.bank.transfers).toHaveLength(4);
  });

  it("repeats a transfer whose outcome was lost with the same key, so the money moves once", async () => {
    const { policyId } = await h.buy();
    h.payoutGateway = {
      send: async (r) => {
        await h.bank.send(r); // the bank pays, then the connection drops
        throw new Error("ECONNRESET");
      },
    };
    expect((await h.runDaily("2028-01-01")).jobs.retrying).toBe(1);
    expect(h.payoutsOf(policyId)[0].status).toBe("PROCESSING");
    expect(h.audited("payout.outcome_unknown")).toHaveLength(1);

    h.payoutGateway = h.bank;
    await h.runDaily("2028-01-02");
    expect(h.payoutsOf(policyId)[0]).toMatchObject({ status: "PAID", attemptCount: 1 });
    expect(h.bank.transfers).toHaveLength(1);
  });

  it("still recovers when a resume attempt also fails and the next one comes too early", async () => {
    const { policyId } = await h.buy();
    h.payoutGateway = { send: () => Promise.reject(new Error("bank is down")) };
    await h.runDaily("2028-01-01");
    h.now = new Date(h.now.getTime() + 20 * MINUTE);
    await h.runDaily(); // resumed, still down
    h.now = new Date(h.now.getTime() + 10 * MINUTE);
    await h.runDaily(); // too early: nothing to take over yet

    h.payoutGateway = h.bank;
    await h.runDaily("2028-01-02");
    expect(h.payoutsOf(policyId)[0]).toMatchObject({ status: "PAID", attemptCount: 1 });
    expect(h.bank.transfers).toHaveLength(1);
  });
});

describe("failed payments", () => {
  it("retries every day, tells the customer once, and pays after they correct their account", async () => {
    const { me, policyId } = await h.buy({ account: MOCK_PAYOUT_ACCOUNTS.closed });
    await h.runDaily("2028-01-01");
    expect(h.payoutsOf(policyId)[0]).toMatchObject({ status: "FAILED", failureReason: "Account closed" });
    await h.runDaily(); // same day: not again
    expect(h.payoutsOf(policyId)[0].attemptCount).toBe(1);
    await h.runDaily("2028-01-02");
    expect(h.payoutsOf(policyId)[0].attemptCount).toBe(2);
    expect(h.notificationTypes().filter((t) => t === "payout.failed")).toHaveLength(1);

    await h.payouts.changeAccount(me, policyId, MOCK_PAYOUT_ACCOUNTS.valid);
    await h.runDaily(); // no need to wait for tomorrow
    expect(h.payoutsOf(policyId)[0].status).toBe("PAID");
    expect(h.bank.transfers.map((t) => t.idempotencyKey)).toEqual([`payout:${policyId}:2028-01:attempt-3`]);
  });

  it("asks for an account when there is none, and keeps the payment owed", async () => {
    const { policyId } = await h.buy({ account: null });
    await h.runDaily("2028-01-01");
    expect(h.payoutsOf(policyId)[0]).toMatchObject({ status: "FAILED", failureReason: "No bank account on file" });
    expect(h.store.notifications.at(-1)!.body).toContain("add a bank account");
  });
});

describe("changing the payout account", () => {
  it("is for the owner only, and is audited and notified without revealing the account", async () => {
    const { me, policyId } = await h.buy();
    const { me: other } = await h.buy();
    h.store.audit.length = 0;

    expect((await errorOf(h.payouts.changeAccount(other, policyId, MOCK_PAYOUT_ACCOUNTS.closed))).code).toBe(
      "NOT_FOUND",
    );
    expect((await errorOf(h.payouts.changeAccount(officer, policyId, MOCK_PAYOUT_ACCOUNTS.closed))).code).toBe(
      "FORBIDDEN",
    );
    await h.payouts.changeAccount(me, policyId, MOCK_PAYOUT_ACCOUNTS.closed);

    expect(h.audited("policy.payout_account_changed")).toHaveLength(1);
    expect(h.notificationTypes()).toContain("payout.account_changed");
    expect(JSON.stringify([h.store.audit, h.store.notifications])).not.toContain("acct_mock");
  });
});

describe("policiesByStatus", () => {
  it("visits every policy exactly once, across pages", async () => {
    for (let i = 0; i < 5; i++) await h.buy();
    const seen: string[] = [];
    for await (const p of policiesByStatus(h.uow, "ACTIVE_ACCUMULATING", {}, 2)) seen.push(p.id);
    expect(seen).toHaveLength(5);
    expect(new Set(seen)).toEqual(new Set(h.store.policies.keys()));
  });
});

describe("income dashboard", () => {
  it("shows what was received and what comes next, and keeps the account token on the server", async () => {
    const { me, policyId } = await h.buy();
    await h.runDaily("2028-01-01");
    await h.runDaily("2028-02-01");
    const monthly = h.store.payoutSchedules.get(policyId)!.monthlyAmountMinor;

    const detail = await h.policies.getDetail(me, policyId);
    expect(detail.outlook).toBeNull(); // the fund has been exchanged for an income
    expect(detail.income).toMatchObject({
      receivedMinor: 2 * monthly,
      owedMinor: 0,
      next: { periodStart: "2028-03-01", amountMinor: monthly },
    });
    expect(detail.payoutAccount).toBe("Test bank account ending 6789");
    expect(JSON.stringify(detail)).not.toContain(MOCK_PAYOUT_ACCOUNTS.valid);
  });
});
