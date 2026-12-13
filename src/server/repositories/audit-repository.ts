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

export interface AuditRepository {
  append(entry: AuditEntryInput): Promise<void>;
}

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
  };
}
