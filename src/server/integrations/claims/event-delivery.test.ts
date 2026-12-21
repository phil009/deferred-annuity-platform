import { beforeEach, describe, expect, it } from "vitest";
import { at, Harness, officer } from "../../../../tests/support/service-harness";
import type { ClaimsWebhook, DeliveryResult } from "./claims-webhook";
import type { ClaimsEvent } from "./contract";
import { createDailyRun } from "../../jobs/daily-run";
import { createEventDelivery } from "./event-delivery";

/** A Claims System that answers from a script and remembers what it received. */
class FakeClaims implements ClaimsWebhook {
  received: ClaimsEvent[] = [];
  answer: DeliveryResult = { outcome: "delivered" };
  async send(event: ClaimsEvent) {
    this.received.push(event);
    return this.answer;
  }
}

let h: Harness;
let claims: FakeClaims;
let configured: boolean;
const delivery = () =>
  createEventDelivery({ uow: h.uow, clock: () => h.now, webhook: () => (configured ? claims : null) });

/** A death reported on 1 Feb 2027, leaving one ClaimRaised in the outbox. */
async function claimWaiting() {
  const { policyId } = await h.buy();
  h.now = at("2027-02-01");
  await h.reportDeath(officer, policyId, "2027-01-20");
  return policyId;
}
const outbox = () => h.store.events;
const minutes = (n: number) => new Date(at("2027-02-01").getTime() + n * 60_000);

beforeEach(() => {
  h = new Harness();
  claims = new FakeClaims();
  configured = true;
});

describe("event delivery", () => {
  it("sends a new event once, marks it delivered, and does not send it again", async () => {
    const policyId = await claimWaiting();

    expect(await delivery().deliver()).toEqual({ delivered: 1, retrying: 0, rejected: 0 });
    expect(await delivery().deliver()).toEqual({ delivered: 0, retrying: 0, rejected: 0 });

    expect(claims.received).toMatchObject([{ version: 1, type: "ClaimRaised", policyId, id: outbox()[0].id }]);
    expect(outbox()[0].publishedAt).toEqual(at("2027-02-01"));
  });

  it("does nothing, and keeps the event, until the connection is configured", async () => {
    await claimWaiting();
    configured = false;
    expect(await delivery().deliver()).toEqual({ delivered: 0, retrying: 0, rejected: 0 });
    expect(outbox()[0]).toMatchObject({ publishedAt: null, attempts: 0 });

    configured = true;
    expect(await delivery().deliver()).toMatchObject({ delivered: 1 });
  });

  it("waits longer after each failure, keeps the same event id, and never gives up", async () => {
    await claimWaiting();
    claims.answer = { outcome: "retry", reason: "The Claims System answered 503" };
    const waits: number[] = [];
    for (let attempt = 0; attempt < 7; attempt++) {
      await delivery().deliver();
      const next = outbox()[0].nextAttemptAt!;
      waits.push((next.getTime() - h.now.getTime()) / 60_000);
      // Too early: nothing is sent.
      h.now = new Date(next.getTime() - 1);
      expect(await delivery().deliver()).toMatchObject({ retrying: 0 });
      h.now = next;
    }
    expect(waits).toEqual([1, 5, 15, 60, 360, 360, 360]);
    expect(new Set(claims.received.map((e) => e.id)).size).toBe(1);
    expect(outbox()[0]).toMatchObject({
      publishedAt: null,
      failedAt: null,
      lastError: "The Claims System answered 503",
    });

    claims.answer = { outcome: "delivered" };
    expect(await delivery().deliver()).toMatchObject({ delivered: 1 });
  });

  it("stops sending an event the Claims System refuses as invalid, and records why", async () => {
    const policyId = await claimWaiting();
    claims.answer = { outcome: "rejected", reason: "The Claims System answered 422" };

    expect(await delivery().deliver()).toMatchObject({ rejected: 1 });
    h.now = minutes(60 * 24 * 30);
    expect(await delivery().deliver()).toMatchObject({ rejected: 0 });

    expect(claims.received).toHaveLength(1);
    expect(outbox()[0]).toMatchObject({ failedAt: at("2027-02-01"), lastError: "The Claims System answered 422" });
    expect(h.audited("event.rejected_by_claims")).toMatchObject([
      { actorId: null, entityId: policyId, metadata: { type: "ClaimRaised" } },
    ]);
  });

  it("works through a backlog in batches, oldest first, in one call", async () => {
    await claimWaiting();
    await claimWaiting();
    await claimWaiting();
    expect(await delivery().deliver({ batchSize: 2 })).toEqual({ delivered: 3, retrying: 0, rejected: 0 });
    expect(claims.received.map((e) => e.id)).toEqual(outbox().map((e) => e.id));
  });

  it("does not send an event that failed again in the same call", async () => {
    await claimWaiting();
    await claimWaiting();
    claims.answer = { outcome: "retry", reason: "down" };
    expect(await delivery().deliver({ batchSize: 1 })).toEqual({ delivered: 0, retrying: 2, rejected: 0 });
    expect(claims.received).toHaveLength(2);
  });

  it("starts no new batch once the time budget is spent", async () => {
    await claimWaiting();
    await claimWaiting();
    await claimWaiting();
    // Each send takes 20 seconds of the 30-second budget.
    const send = claims.send.bind(claims);
    claims.send = async (event) => {
      h.now = new Date(h.now.getTime() + 20_000);
      return send(event);
    };
    expect(await delivery().deliver({ batchSize: 1, timeBudgetMs: 30_000 })).toMatchObject({ delivered: 2 });
    expect(await delivery().deliver({ batchSize: 1, timeBudgetMs: 30_000 })).toMatchObject({ delivered: 1 });
  });

  it("is part of the daily run, after the jobs", async () => {
    const policyId = await claimWaiting();
    // The harness's own daily run has no delivery; build one that does.
    const run = createDailyRun({
      uow: h.uow,
      clock: () => h.now,
      contributions: h.contributions,
      purchase: h.purchase,
      payouts: h.payouts,
      proofOfLife: h.proofOfLife,
      events: delivery(),
    });
    const summary = await run.run({ actor: null, workerId: "test" });
    expect(summary.eventsDelivered).toBe(1);
    expect(claims.received).toMatchObject([{ policyId }]);
  });
});
