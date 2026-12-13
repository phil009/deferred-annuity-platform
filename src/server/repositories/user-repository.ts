import type { AppRole } from "@/domain/auth/permissions";
import type { DbClient } from "../db";

export interface AppUserRecord {
  id: string;
  email: string;
  role: AppRole;
  customerId: string | null;
  createdAt: Date;
}

export interface UserRepository {
  findById(id: string): Promise<AppUserRecord | null>;
  /** Creates the user if missing; never changes the role of an existing user. */
  ensure(input: { id: string; email: string }): Promise<AppUserRecord>;
  list(params: { take: number }): Promise<AppUserRecord[]>;
  updateRole(id: string, role: AppRole): Promise<AppUserRecord>;
}

const select = {
  id: true,
  email: true,
  role: true,
  createdAt: true,
  customer: { select: { id: true } },
} as const;

type Row = {
  id: string;
  email: string;
  role: AppRole;
  createdAt: Date;
  customer: { id: string } | null;
};

function toRecord(row: Row): AppUserRecord {
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    createdAt: row.createdAt,
    customerId: row.customer?.id ?? null,
  };
}

export function prismaUserRepository(client: DbClient): UserRepository {
  return {
    async findById(id) {
      const row = await client.user.findUnique({ where: { id }, select });
      return row ? toRecord(row) : null;
    },
    async ensure({ id, email }) {
      // New sign-ups are always customers. Staff roles are only granted by an admin.
      const row = await client.user.upsert({
        where: { id },
        create: { id, email: email.toLowerCase(), role: "CUSTOMER" },
        update: {},
        select,
      });
      return toRecord(row);
    },
    async list({ take }) {
      const rows = await client.user.findMany({ select, orderBy: { createdAt: "desc" }, take });
      return rows.map(toRecord);
    },
    async updateRole(id, role) {
      const row = await client.user.update({ where: { id }, data: { role }, select });
      return toRecord(row);
    },
  };
}
