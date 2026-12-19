import type { AppRole } from "@/domain/auth/permissions";
import type { Prisma } from "@/generated/prisma/client";
import type { DbClient } from "../db";

export interface AuditEntryInput {
  /** Null for system actions (scheduled jobs). */
  actorId: string | null;
  actorRole: AppRole | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata?: Record<string, unknown>;
}

export interface AuditRecord extends Required<AuditEntryInput> {
  id: string;
  actorEmail: string | null;
  /** The policy the entry is about, if any. */
  policyId: string | null;
  createdAt: Date;
}

export type AuditActor = "CUSTOMER" | "STAFF" | "SYSTEM";

export interface AuditQuery {
  policyId?: string;
  /** Everything starting with this, e.g. "payout." */
  actionPrefix?: string;
  actor?: AuditActor;
  from?: Date;
  /** Exclusive. */
  before?: Date;
  take: number;
  /** The last id of the previous page. */
  afterId?: string;
}

/** Read and append only: there is deliberately no way to change or remove an entry. */
export interface AuditRepository {
  append(entry: AuditEntryInput): Promise<void>;
  /** Newest first. */
  list(query: AuditQuery): Promise<AuditRecord[]>;
}

const actorFilter = {
  CUSTOMER: { actorRole: "CUSTOMER" },
  STAFF: { actorRole: { in: ["OPERATIONS_OFFICER", "ADMIN"] } },
  SYSTEM: { actorId: null },
} satisfies Record<AuditActor, Prisma.AuditLogWhereInput>;

export function prismaAuditRepository(client: DbClient): AuditRepository {
  return {
    async append(entry) {
      await client.auditLog.create({
        data: {
          actorId: entry.actorId,
          actorRole: entry.actorRole,
          action: entry.action,
          entityType: entry.entityType,
          entityId: entry.entityId,
          metadata: (entry.metadata ?? {}) as Prisma.InputJsonValue,
        },
      });
    },
    async list({ policyId, actionPrefix, actor, from, before, take, afterId }) {
      const rows = await client.auditLog.findMany({
        where: {
          policyId,
          ...(actionPrefix ? { action: { startsWith: actionPrefix } } : {}),
          ...(actor ? actorFilter[actor] : {}),
          ...(from || before ? { createdAt: { gte: from, lt: before } } : {}),
        },
        include: { actor: { select: { email: true } } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take,
        // Continues from a row, not a page number: entries written meanwhile cannot shift the pages.
        ...(afterId ? { cursor: { id: afterId }, skip: 1 } : {}),
      });
      return rows.map(({ actor: user, metadata, ...row }) => ({
        ...row,
        metadata: metadata as Record<string, unknown>,
        actorEmail: user?.email ?? null,
      }));
    },
  };
}
