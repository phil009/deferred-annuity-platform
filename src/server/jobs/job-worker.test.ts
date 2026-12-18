import { beforeEach, describe, expect, it } from "vitest";
import { InMemoryStore, inMemoryUnitOfWork } from "../repositories/in-memory";
import { STALE_JOB_MS, createJobWorker, retryDelayMs } from "./job-worker";

let store: InMemoryStore;
let now: Date;
const uow = () => inMemoryUnitOfWork(store);

beforeEach(() => {
  store = new InMemoryStore();
  now = new Date("2027-01-05T06:00:00Z");
  store.clock = () => now;
});

const enqueue = (type: string, dedupeKey = type) =>
  uow()((r) => r.jobs.enqueue({ type, payload: { n: 1 }, dedupeKey }));
const jobs = () => [...store.jobs.values()];

describe("job worker", () => {
  it("runs each job once and records success", async () => {
    const seen: unknown[] = [];
    await enqueue("ok");
    expect(await enqueue("ok")).toBe(false); // deduplicated
    const worker = createJobWorker({ uow: uow(), clock: () => now, handlers: { ok: async (p) => seen.push(p) } });

    expect(await worker.drain({ workerId: "w1", maxJobs: 10 })).toEqual({ succeeded: 1, retrying: 0, dead: 0 });
    expect(await worker.drain({ workerId: "w1", maxJobs: 10 })).toEqual({ succeeded: 0, retrying: 0, dead: 0 });
    expect(seen).toEqual([{ n: 1 }]);
    expect(jobs()[0]).toMatchObject({ status: "SUCCEEDED", attempts: 1 });
  });

  it("retries a failing job with growing delays, then gives up", async () => {
    await enqueue("flaky");
    const worker = createJobWorker({
      uow: uow(),
      clock: () => now,
      handlers: {
        flaky: async () => {
          throw new Error("database timeout");
        },
      },
    });

    for (let attempt = 1; attempt <= 5; attempt++) {
      await worker.drain({ workerId: "w", maxJobs: 10 });
      const job = jobs()[0];
      expect(job.attempts).toBe(attempt);
      if (attempt < 5) {
        expect(job).toMatchObject({ status: "FAILED", lastError: "Error: database timeout" });
        expect(job.runAt).toEqual(new Date(now.getTime() + retryDelayMs(attempt)));
        now = job.runAt;
      }
    }
    expect(jobs()[0].status).toBe("DEAD");
  });

  it("marks a job of unknown type dead straight away", async () => {
    await enqueue("mystery");
    const worker = createJobWorker({ uow: uow(), clock: () => now, handlers: {} });
    expect(await worker.drain({ workerId: "w", maxJobs: 10 })).toEqual({ succeeded: 0, retrying: 0, dead: 1 });
  });

  it("takes over a job whose worker died mid-run", async () => {
    await enqueue("ok");
    await uow()((r) => r.jobs.claimBatch({ workerId: "dead-worker", now, limit: 1, staleBefore: now }));
    const worker = createJobWorker({ uow: uow(), clock: () => now, handlers: { ok: async () => undefined } });

    expect((await worker.drain({ workerId: "w2", maxJobs: 10 })).succeeded).toBe(0); // still locked
    now = new Date(now.getTime() + STALE_JOB_MS + 1);
    expect((await worker.drain({ workerId: "w2", maxJobs: 10 })).succeeded).toBe(1);
  });

  it("stops at maxJobs", async () => {
    for (let i = 0; i < 5; i++) await enqueue("ok", `ok-${i}`);
    const worker = createJobWorker({ uow: uow(), clock: () => now, handlers: { ok: async () => undefined } });
    expect((await worker.drain({ workerId: "w", maxJobs: 3, batchSize: 2 })).succeeded).toBe(3);
  });
});
