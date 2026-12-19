import { beforeEach, describe, expect, it } from "vitest";
import { at, errorOf, Harness, officer, PNG } from "../../../tests/support/service-harness";
import { MOCK_PAYOUT_ACCOUNTS } from "../payments/mock-tokens";

let h: Harness;

beforeEach(() => {
  h = new Harness();
});

describe("access", () => {
  it("is for staff only", async () => {
    const { me, policyId } = await h.buy();
    const calls = (who: typeof me | null) => [
      h.operations.overview(who),
      h.operations.searchPolicies(who, {}),
      h.operations.policyFile(who, policyId),
      h.operations.auditTrail(who, {}),
    ];
    for (const call of calls(me)) expect((await errorOf(call)).code).toBe("FORBIDDEN");
    for (const call of calls(null)) expect((await errorOf(call)).code).toBe("UNAUTHENTICATED");
  });
});

describe("searching policies", () => {
  it("finds by part of a policy number, name or email, in any letter case", async () => {
    await h.buy();
    const { policyId } = await h.buy();
    for (const text of ["test-2", "CUSTOMER 2", "c2@MAIL"]) {
      const { items } = await h.operations.searchPolicies(officer, { text });
      expect(items.map((i) => i.id)).toEqual([policyId]);
    }
    expect((await h.operations.searchPolicies(officer, { text: "nobody" })).items).toEqual([]);
  });

  it("filters by status, and lists the newest first when nothing is typed", async () => {
    const first = await h.buy();
    const second = await h.buy();
    const { items } = await h.operations.searchPolicies(officer, { text: "  " });
    expect(items.map((i) => i.id)).toEqual([second.policyId, first.policyId]);
    await h.reportDeath(officer, first.policyId, "2026-12-13");
    const ended = await h.operations.searchPolicies(officer, { status: "TERMINATED" });
    expect(ended.items.map((i) => i.id)).toEqual([first.policyId]);
  });

  it("pages through everything once", async () => {
    for (let i = 0; i < 23; i++) await h.buy();
    const one = await h.operations.searchPolicies(officer, {});
    expect(one.items).toHaveLength(20);
    const two = await h.operations.searchPolicies(officer, { afterId: one.nextId! });
    expect(two.items).toHaveLength(3);
    expect(two.nextId).toBeNull();
    expect(new Set([...one.items, ...two.items].map((i) => i.id)).size).toBe(23);
  });

  it("offers no further page when the last one is exactly full", async () => {
    for (let i = 0; i < 20; i++) await h.buy();
    expect((await h.operations.searchPolicies(officer, {})).nextId).toBeNull();
  });
});

describe("a policy's file", () => {
  it("shows the customer, the history and the claim, and records that staff opened it", async () => {
    const { policyId } = await h.buy();
    await h.reportDeath(officer, policyId, "2026-12-13");
    const file = await h.operations.policyFile(officer, policyId);

    expect(file.customer).toMatchObject({ fullName: "Customer 1", email: "c1@mail.example" });
    expect(file.history.map((s) => s.to)).toEqual(["QUOTED", "PENDING_PAYMENT", "ACTIVE_ACCUMULATING", "TERMINATED"]);
    expect(file.events.map((e) => e.type)).toEqual(["ClaimRaised"]);
    expect(h.audited("policy.viewed")).toMatchObject([{ actorId: officer.id, entityId: policyId }]);
  });

  it("lists the customer's other open policies, which a death report would also end", async () => {
    const { me, policyId } = await h.buy();
    await h.buy(); // someone else's
    const second = await h.applyAgain(me);
    expect((await h.operations.policyFile(officer, policyId)).otherOpenPolicies).toEqual([
      { id: second.id, policyNumber: second.policyNumber },
    ]);
  });

  it("says when there is no such policy", async () => {
    const missing = "00000000-0000-4000-8000-000000000000";
    expect((await errorOf(h.operations.policyFile(officer, missing))).code).toBe("NOT_FOUND");
    expect(h.audited("policy.viewed")).toEqual([]);
  });
});

describe("the overview", () => {
  it("counts policies by status and what needs attention", async () => {
    const { me, policyId } = await h.buy({ account: MOCK_PAYOUT_ACCOUNTS.closed });
    await h.buy();
    await h.runDaily("2028-01-01");
    await h.runDaily("2028-06-01");
    await h.proofOfLife.submit(me, h.checksOf(policyId)[0].id, { type: "SELFIE", bytes: PNG });

    const overview = await h.operations.overview(officer);
    expect(overview.policies).toMatchObject({ PAYOUT_ACTIVE: 2, TERMINATED: 0 });
    expect(overview.reviewsWaiting).toBe(1);
    expect(overview.failedPayouts).toBe(h.payoutsOf(policyId).length);
    expect(overview.deadJobs).toBe(0);
  });
});

describe("the audit trail", () => {
  it("shows everything about one policy, whatever each entry is attached to", async () => {
    const { policyId } = await h.buy();
    await h.buy();
    await h.runDaily("2028-01-01");
    const policyNumber = h.policy(policyId).policyNumber;
    const { items } = await h.operations.auditTrail(officer, { policyNumber: ` ${policyNumber.toLowerCase()} ` });

    const actions = items.map((i) => i.action);
    expect(actions).toEqual(expect.arrayContaining(["policy.quoted", "policy.payout_started", "payout.paid"]));
    expect(items.every((i) => i.policyId === policyId)).toBe(true);
    expect((await h.operations.auditTrail(officer, { policyNumber: "LCA-NONE" })).items).toEqual([]);
  });

  it("filters by area, by who acted, and by Lagos calendar days", async () => {
    await h.buy();
    h.now = new Date("2026-12-14T22:30:00Z"); // 23:30 on the 14th in Lagos
    await h.runDaily();
    h.now = new Date("2026-12-14T23:30:00Z"); // 00:30 on the 15th
    await h.runDaily();

    const trail = async (q: Parameters<typeof h.operations.auditTrail>[1]) =>
      (await h.operations.auditTrail(officer, q)).items;
    expect((await trail({ area: "jobs" })).map((i) => i.action)).toEqual(["jobs.daily_run", "jobs.daily_run"]);
    expect(await trail({ area: "jobs", from: "2026-12-15" })).toHaveLength(1);
    expect(await trail({ area: "jobs", to: "2026-12-14" })).toHaveLength(1);
    expect((await trail({ actor: "SYSTEM" })).every((i) => i.actorId === null)).toBe(true);
    const byCustomer = await trail({ actor: "CUSTOMER" });
    expect(byCustomer.length).toBeGreaterThan(0);
    expect(byCustomer.every((i) => i.actorEmail === "c1@mail.example")).toBe(true);
    expect(await trail({ actor: "STAFF" })).toEqual([]);
  });

  it("pages from the newest, without repeating entries written in between", async () => {
    for (let day = 1; day <= 28; day++) await h.runDaily(`2027-01-${String(day).padStart(2, "0")}`);
    for (let day = 1; day <= 28; day++) await h.runDaily(`2027-02-${String(day).padStart(2, "0")}`);
    const one = await h.operations.auditTrail(officer, {});
    expect(one.items).toHaveLength(50);
    expect(one.items[0].createdAt).toEqual(at("2027-02-28"));
    await h.runDaily("2027-03-01");
    const two = await h.operations.auditTrail(officer, { afterId: one.nextId! });
    expect(two.items).toHaveLength(6);
    expect(two.nextId).toBeNull();
  });
});
