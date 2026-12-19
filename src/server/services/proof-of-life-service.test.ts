import { beforeEach, describe, expect, it } from "vitest";
import { MAX_DOCUMENT_BYTES } from "@/domain/documents/file-type";
import { errorOf, Harness, officer, PNG } from "../../../tests/support/service-harness";
import type { CurrentUser } from "../auth/guards";

let h: Harness;
const evidence = { type: "SELFIE" as const, bytes: PNG };

beforeEach(() => {
  h = new Harness();
});

/** Income from 1 Jan 2028; the first check is due 1 Jul 2028, opens 1 Jun, grace ends 31 Jul. */
async function withOpenCheck() {
  const { me, policyId } = await h.buy();
  for (let m = 1; m <= 6; m++) await h.runDaily(`2028-0${m}-01`);
  return { me, policyId, checkId: h.checksOf(policyId)[0].id };
}

async function suspended() {
  const ctx = await withOpenCheck();
  await h.runDaily("2028-07-01");
  await h.runDaily("2028-08-01");
  expect(h.policy(ctx.policyId).status).toBe("PAYOUT_SUSPENDED");
  return ctx;
}

describe("opening and chasing checks", () => {
  it("opens a check 30 days ahead, reminds on the due date, and says each thing once", async () => {
    const { policyId } = await withOpenCheck();
    expect(h.checksOf(policyId)).toEqual([
      expect.objectContaining({ dueDate: "2028-07-01", graceEndsOn: "2028-07-31", status: "DUE" }),
    ]);
    await h.runDaily("2028-06-02");
    await h.runDaily("2028-07-01");
    await h.runDaily("2028-07-02");
    const types = h.notificationTypes();
    expect(types.filter((t) => t === "proof_of_life.due")).toHaveLength(1);
    expect(types.filter((t) => t === "proof_of_life.overdue")).toHaveLength(1);
  });

  it("keeps paying during the grace period, then suspends and tells the customer", async () => {
    const { policyId, checkId } = await withOpenCheck();
    await h.runDaily("2028-07-31"); // the last day of grace
    expect(h.policy(policyId).status).toBe("PAYOUT_ACTIVE");
    expect(h.bank.transfers).toHaveLength(7);

    await h.runDaily("2028-08-01");
    expect(h.policy(policyId).status).toBe("PAYOUT_SUSPENDED");
    expect(h.store.checks.get(checkId)!.status).toBe("MISSED");
    expect(h.bank.transfers).toHaveLength(7); // August is held
    expect(h.notificationTypes().at(-1)).toBe("payout.suspended");
    expect(h.audited("policy.payouts_suspended")).toMatchObject([{ actorId: null, entityId: policyId }]);

    await h.runDaily("2028-09-01");
    expect(h.bank.transfers).toHaveLength(7);
  });

  it("does not suspend someone whose evidence is waiting for us to review it", async () => {
    const { me, policyId, checkId } = await withOpenCheck();
    await h.proofOfLife.submit(me, checkId, evidence);
    await h.runDaily("2028-08-01");
    expect(h.policy(policyId).status).toBe("PAYOUT_ACTIVE");
    expect(h.bank.transfers).toHaveLength(8);
  });
});

describe("submitting evidence", () => {
  it("stores the file privately under a random name and puts the check in the review queue", async () => {
    const { me, checkId } = await withOpenCheck();
    await h.proofOfLife.submit(me, checkId, evidence);

    expect(h.store.checks.get(checkId)!.status).toBe("SUBMITTED");
    const [key] = [...h.storage.files.keys()];
    expect(key).toMatch(new RegExp(`^proof-of-life/${checkId}/[0-9a-f-]{36}\\.png$`));
    expect(h.store.documents).toEqual([
      expect.objectContaining({ storageKey: key, mimeType: "image/png", sizeBytes: PNG.length, type: "SELFIE" }),
    ]);
    expect(h.store.documents[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    const queue = await h.proofOfLife.reviewQueue(officer);
    expect(queue).toMatchObject([{ check: { id: checkId }, customerName: "Customer 1", document: { type: "SELFIE" } }]);
  });

  it("rejects files that are not really images or PDFs, are empty, or are too big", async () => {
    const { me, checkId } = await withOpenCheck();
    const html = new TextEncoder().encode("<script>alert(1)</script>");
    const big = new Uint8Array(MAX_DOCUMENT_BYTES + 1);
    big.set(PNG);
    for (const bytes of [html, new Uint8Array(), big]) {
      expect((await errorOf(h.proofOfLife.submit(me, checkId, { type: "SELFIE", bytes }))).code).toBe("VALIDATION");
    }
    expect(h.storage.files.size).toBe(0);
  });

  it("is only for the policy's owner", async () => {
    const { checkId } = await withOpenCheck();
    const { me: other } = await h.buy();
    expect((await errorOf(h.proofOfLife.submit(other, checkId, evidence))).code).toBe("NOT_FOUND");
    expect((await errorOf(h.proofOfLife.submit(officer, checkId, evidence))).code).toBe("FORBIDDEN");
    expect((await errorOf(h.proofOfLife.submit(null, checkId, evidence))).code).toBe("UNAUTHENTICATED");
    expect(h.storage.files.size).toBe(0);
  });

  it("refuses a second submission and leaves no orphaned file behind", async () => {
    const { me, checkId } = await withOpenCheck();
    await h.proofOfLife.submit(me, checkId, evidence);
    expect((await errorOf(h.proofOfLife.submit(me, checkId, evidence))).code).toBe("INVALID_STATE");

    // The same, when both requests passed the first check before either was saved.
    const put = h.storage.put.bind(h.storage);
    const check = h.store.checks.get(checkId)!;
    h.store.checks.set(checkId, { ...check, status: "DUE" });
    h.storage.put = async (...args) => {
      await put(...args);
      h.store.checks.set(checkId, { ...check, status: "SUBMITTED" });
    };
    expect((await errorOf(h.proofOfLife.submit(me, checkId, evidence))).code).toBe("CONFLICT");
    expect(h.storage.files.size).toBe(1);
    expect(h.store.documents).toHaveLength(1);
  });
});

describe("reviewing", () => {
  it("approving a missed check resumes payments and pays the held months once each", async () => {
    const { me, policyId, checkId } = await suspended();
    await h.runDaily("2028-09-10");
    const before = await h.policies.getDetail(me, policyId);
    expect(before.income!.owedMinor).toBe(2 * h.store.payoutSchedules.get(policyId)!.monthlyAmountMinor);

    await h.proofOfLife.submit(me, checkId, evidence);
    expect(h.policy(policyId).status).toBe("PAYOUT_SUSPENDED"); // sending evidence is not enough
    await h.proofOfLife.approve(officer, checkId);
    expect(h.policy(policyId).status).toBe("PAYOUT_ACTIVE");
    expect(h.store.checks.get(checkId)).toMatchObject({ status: "APPROVED", reviewedById: officer.id });

    await h.runDaily("2028-09-11");
    await h.runDaily("2028-09-12");
    expect(
      h
        .payoutsOf(policyId)
        .map((p) => p.periodStart)
        .slice(-2),
    ).toEqual(["2028-08-01", "2028-09-01"]);
    expect(h.payoutsOf(policyId).every((p) => p.status === "PAID")).toBe(true);
    expect(h.bank.transfers).toHaveLength(9);
    expect(h.audited("proof_of_life.approved")).toMatchObject([{ actorId: officer.id }]);
    expect(h.audited("policy.payouts_resumed")).toMatchObject([{ actorId: officer.id }]);
  });

  it("rejecting needs a reason, tells the customer, and leaves time to send something better", async () => {
    const { me, policyId, checkId } = await withOpenCheck();
    h.now = new Date("2028-07-30T10:00:00Z");
    await h.proofOfLife.submit(me, checkId, evidence);
    expect((await errorOf(h.proofOfLife.reject(officer, checkId, "  "))).code).toBe("VALIDATION");
    await h.proofOfLife.reject(officer, checkId, "The face is not visible");

    expect(h.store.checks.get(checkId)).toMatchObject({ status: "REJECTED", graceEndsOn: "2028-08-13" });
    expect(h.store.notifications.at(-1)!.body).toContain("The face is not visible");
    await h.runDaily("2028-08-01");
    expect(h.policy(policyId).status).toBe("PAYOUT_ACTIVE");

    await h.proofOfLife.submit(me, checkId, evidence);
    await h.proofOfLife.approve(officer, checkId);
    await h.runDaily("2028-08-14");
    expect(h.policy(policyId).status).toBe("PAYOUT_ACTIVE");
  });

  it("does not resume payments for an old check when a newer one was missed", async () => {
    const { me, policyId, checkId } = await withOpenCheck();
    await h.proofOfLife.submit(me, checkId, evidence); // and then nobody reviews it for months
    await h.runDaily("2028-12-02");
    await h.runDaily("2029-02-01");
    expect(h.policy(policyId).status).toBe("PAYOUT_SUSPENDED");
    await h.proofOfLife.approve(officer, checkId);
    expect(h.policy(policyId).status).toBe("PAYOUT_SUSPENDED");
  });

  it("is for staff only, once, and never for your own policy", async () => {
    const { me, checkId } = await withOpenCheck();
    expect((await errorOf(h.proofOfLife.approve(officer, checkId))).code).toBe("INVALID_STATE"); // nothing sent yet
    await h.proofOfLife.submit(me, checkId, evidence);

    expect((await errorOf(h.proofOfLife.approve(me, checkId))).code).toBe("FORBIDDEN");
    expect((await errorOf(h.proofOfLife.reviewQueue(me))).code).toBe("FORBIDDEN");
    const promoted: CurrentUser = { ...me, role: "OPERATIONS_OFFICER" };
    expect((await errorOf(h.proofOfLife.approve(promoted, checkId))).code).toBe("FORBIDDEN");

    await h.proofOfLife.approve(officer, checkId);
    expect((await errorOf(h.proofOfLife.reject(officer, checkId, "changed my mind"))).code).toBe("INVALID_STATE");
  });
});

describe("viewing evidence", () => {
  it("gives a 60-second link to the owner and to staff, and records when staff look", async () => {
    const { me, checkId } = await withOpenCheck();
    await h.proofOfLife.submit(me, checkId, evidence);
    const [{ id }] = h.store.documents;

    expect(await h.proofOfLife.documentUrl(me, id)).toContain("expires=60");
    expect(h.audited("document.viewed")).toHaveLength(0);
    expect(await h.proofOfLife.documentUrl(officer, id)).toContain("expires=60");
    expect(h.audited("document.viewed")).toMatchObject([{ actorId: officer.id, entityId: id }]);

    const { me: other } = await h.buy();
    expect((await errorOf(h.proofOfLife.documentUrl(other, id))).code).toBe("NOT_FOUND");
    expect((await errorOf(h.proofOfLife.documentUrl(null, id))).code).toBe("UNAUTHENTICATED");
  });
});
