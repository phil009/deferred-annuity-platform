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
  /** Null until it has been delivered. */
  publishedAt: Date | null;
}

export interface EventRepository {
  /** Saved in the caller's transaction, so an event exists if and only if the change it reports does. */
  append(event: NewDomainEvent): Promise<void>;
  /** Oldest first. */
  listByPolicy(policyId: string): Promise<DomainEventRecord[]>;
}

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
      return rows.map((e) => ({
        id: e.id,
        type: e.type as DomainEventType,
        policyId: e.aggregateId,
        payload: e.payload as Record<string, unknown>,
        occurredAt: e.occurredAt,
        publishedAt: e.publishedAt,
      }));
    },
  };
}
