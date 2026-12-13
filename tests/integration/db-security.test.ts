/**
 * Database-level security guarantees. These run against a real Postgres with all migrations applied.
 */
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

afterAll(() => prisma.$disconnect());

describe("row level security", () => {
  it("is enabled on every table in the public schema", async () => {
    const rows = await prisma.$queryRaw<{ tablename: string; rowsecurity: boolean }[]>`
      SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public'`;
    expect(rows.length).toBeGreaterThan(0);
    const unprotected = rows.filter((r) => !r.rowsecurity).map((r) => r.tablename);
    expect(unprotected).toEqual([]);
  });

  it.runIf(Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL))(
    "returns nothing through the public Supabase REST API, even with the publishable key",
    async () => {
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/users?select=*`, {
        headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY! },
      });
      // Either denied outright (privileges revoked) or an empty result (RLS): never data.
      if (res.ok) {
        expect(await res.json()).toEqual([]);
      } else {
        expect([401, 403, 404]).toContain(res.status);
      }
    },
  );
});

describe("audit log", () => {
  async function insertEntry() {
    return prisma.auditLog.create({
      data: { action: "test.append_only", entityType: "test", entityId: randomUUID(), metadata: {} },
    });
  }

  it("accepts new entries", async () => {
    const entry = await insertEntry();
    expect(entry.id).toBeTruthy();
  });

  it("rejects updates", async () => {
    const entry = await insertEntry();
    await expect(prisma.auditLog.update({ where: { id: entry.id }, data: { action: "tampered" } })).rejects.toThrow(
      /append-only/,
    );
  });

  it("rejects deletes", async () => {
    const entry = await insertEntry();
    await expect(prisma.auditLog.delete({ where: { id: entry.id } })).rejects.toThrow(/append-only/);
  });
});

describe("check constraints", () => {
  it("rejects a negative payout amount at the database level", async () => {
    await expect(
      prisma.$executeRaw`INSERT INTO payouts (id, policy_id, period_start, amount_minor, idempotency_key, updated_at)
                         VALUES (gen_random_uuid(), gen_random_uuid(), '2030-01-01', -1, ${randomUUID()}, now())`,
    ).rejects.toThrow(/payouts_amount_positive/);
  });
});
