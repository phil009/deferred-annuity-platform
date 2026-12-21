import type { Prisma } from "@/generated/prisma/client";
import type { DbClient } from "../db";

/** Events other systems act on. The Claims System is separate: this table is our side of the contract. */
export type DomainEventType = "ClaimRaised" | "PaymentSettledAfterTermination";

export interface NewDomainEvent {
  type: DomainEventType;
  policyId: string;
  payload: Record<string, unknown>;
}

export interface DomainEventRecord extends NewDomainEvent {
  id: string;
  occurredAt: Date;
  /** Null until the Claims System has accepted it. */
  publishedAt: Date | null;
  /** Set when the Claims System refused it as invalid. It will not be sent again. */
  failedAt: Date | null;
  lastError: string | null;
}

/** An event taken for delivery. */
export interface ClaimedEvent extends DomainEventRecord {
  /** Including this one. */
  attempts: number;
}

export interface EventRepository {
  /** Saved in the caller's transaction, so an event exists if and only if the change it reports does. */
  append(event: NewDomainEvent): Promise<void>;
  /** Oldest first. */
  listByPolicy(policyId: string): Promise<DomainEventRecord[]>;
  /**
   * Takes up to `limit` events that are due to be sent, oldest first, and holds them until
   * `holdUntil`. SKIP LOCKED means senders running at the same time take different events;
   * an event whose sender died is taken again once the hold runs out.
   */
  claimUndelivered(input: { now: Date; limit: number; holdUntil: Date }): Promise<ClaimedEvent[]>;
  markDelivered(id: string, at: Date): Promise<void>;
  scheduleRetry(id: string, input: { retryAt: Date; error: string }): Promise<void>;
  markRejected(id: string, input: { at: Date; error: string }): Promise<void>;
}

type Row = {
  id: string;
  type: string;
  aggregateId: string;
  payload: unknown;
  occurredAt: Date;
  publishedAt: Date | null;
  failedAt: Date | null;
  lastError: string | null;
};

const toRecord = (e: Row): DomainEventRecord => ({
  id: e.id,
  type: e.type as DomainEventType,
  policyId: e.aggregateId,
  payload: e.payload as Record<string, unknown>,
  occurredAt: e.occurredAt,
  publishedAt: e.publishedAt,
  failedAt: e.failedAt,
  lastError: e.lastError,
});

export function prismaEventRepository(client: DbClient): EventRepository {
  return {
    async append({ type, policyId, payload }) {
      await client.domainEvent.create({
        data: { type, aggregateType: "policy", aggregateId: policyId, payload: payload as Prisma.InputJsonValue },
      });
    },

    async listByPolicy(policyId) {
      const rows = await client.domainEvent.findMany({
        where: { aggregateType: "policy", aggregateId: policyId },
        orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
      });
      return rows.map(toRecord);
    },

    async claimUndelivered({ now, limit, holdUntil }) {
      // One statement: pick, lock and hold, like the job queue.
      const rows = await client.$queryRaw<(Row & { attempts: number })[]>`
        UPDATE domain_events
           SET locked_until = ${holdUntil}, attempts = attempts + 1
         WHERE id IN (
           SELECT id FROM domain_events
            WHERE published_at IS NULL AND failed_at IS NULL
              AND (next_attempt_at IS NULL OR next_attempt_at <= ${now})
              AND (locked_until IS NULL OR locked_until <= ${now})
            ORDER BY occurred_at, id
            LIMIT ${limit}
            FOR UPDATE SKIP LOCKED
         )
        RETURNING id, type, aggregate_id AS "aggregateId", payload, occurred_at AS "occurredAt",
                  published_at AS "publishedAt", failed_at AS "failedAt", last_error AS "lastError", attempts`;
      return rows
        .map((r) => ({ ...toRecord(r), attempts: r.attempts }))
        .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime() || (a.id < b.id ? -1 : 1));
    },

    async markDelivered(id, at) {
      await client.domainEvent.updateMany({
        where: { id, publishedAt: null },
        data: { publishedAt: at, lockedUntil: null, nextAttemptAt: null, lastError: null },
      });
    },

    async scheduleRetry(id, { retryAt, error }) {
      await client.domainEvent.updateMany({
        where: { id, publishedAt: null },
        data: { nextAttemptAt: retryAt, lockedUntil: null, lastError: error },
      });
    },

    async markRejected(id, { at, error }) {
      await client.domainEvent.updateMany({
        where: { id, publishedAt: null },
        data: { failedAt: at, lockedUntil: null, nextAttemptAt: null, lastError: error },
      });
    },
  };
}
