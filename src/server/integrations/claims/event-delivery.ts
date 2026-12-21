import type { UnitOfWork } from "../../repositories";
import type { ClaimedEvent } from "../../repositories/event-repository";
import type { ClaimsWebhook } from "./claims-webhook";
import { toClaimsEvent } from "./contract";

export interface DeliverySummary {
  delivered: number;
  retrying: number;
  rejected: number;
}

export interface EventDelivery {
  /**
   * Sends every event that is due to the Claims System, oldest first, in small batches until none
   * is left or the time budget is spent. Safe to run at any time and from several places at once.
   * Does nothing while the connection is not configured.
   */
  deliver(options?: { batchSize?: number; timeBudgetMs?: number }): Promise<DeliverySummary>;
}

/** Minutes to wait after each failed attempt. The last value repeats: an event is never dropped. */
const BACKOFF_MINUTES = [1, 5, 15, 60, 360];
/** How long a sender holds a batch. Longer than a whole batch can take: 10 sends of up to 10 s each. */
const HOLD_MS = 2 * 60_000;
const BATCH_SIZE = 10;
/** A run starts no new batch after this, so a backlog cannot keep one request busy for long. */
const TIME_BUDGET_MS = 30_000;

export function createEventDelivery(deps: {
  uow: UnitOfWork;
  clock: () => Date;
  /** Null until the Claims System's address and the shared secret are set. */
  webhook: () => ClaimsWebhook | null;
}): EventDelivery {
  return {
    async deliver({ batchSize = BATCH_SIZE, timeBudgetMs = TIME_BUDGET_MS } = {}) {
      const summary: DeliverySummary = { delivered: 0, retrying: 0, rejected: 0 };
      const webhook = deps.webhook();
      if (!webhook) return summary;

      const deadline = deps.clock().getTime() + timeBudgetMs;
      // A failed event is not due again until its retry time, so this cannot spin on one event.
      for (;;) {
        const now = deps.clock();
        if (now.getTime() >= deadline) return summary;
        const events = await deps.uow((r) =>
          r.events.claimUndelivered({ now, limit: batchSize, holdUntil: new Date(now.getTime() + HOLD_MS) }),
        );
        await sendBatch(webhook, events, summary);
        if (events.length < batchSize) return summary;
      }
    },
  };

  async function sendBatch(webhook: ClaimsWebhook, events: ClaimedEvent[], summary: DeliverySummary) {
    // One at a time, outside any transaction: no database connection waits on the network.
    for (const event of events) {
      const result = await webhook.send(toClaimsEvent(event));
      const at = deps.clock();
      if (result.outcome === "delivered") {
        await deps.uow((r) => r.events.markDelivered(event.id, at));
        summary.delivered++;
      } else if (result.outcome === "retry") {
        const wait = BACKOFF_MINUTES[Math.min(event.attempts, BACKOFF_MINUTES.length) - 1] * 60_000;
        await deps.uow((r) =>
          r.events.scheduleRetry(event.id, { retryAt: new Date(at.getTime() + wait), error: result.reason }),
        );
        console.warn(`Event ${event.id} not delivered, will retry: ${result.reason}`);
        summary.retrying++;
      } else {
        await deps.uow(async (r) => {
          await r.events.markRejected(event.id, { at, error: result.reason });
          await r.audit.append({
            actorId: null,
            actorRole: null,
            action: "event.rejected_by_claims",
            entityType: "policy",
            entityId: event.policyId,
            metadata: { eventId: event.id, type: event.type, reason: result.reason },
          });
        });
        console.error(`The Claims System refused event ${event.id}: ${result.reason}`);
        summary.rejected++;
      }
    }
  }
}
