import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { databaseTls } from "./database-connection";
import { env } from "./env";

// One client per server process; reused across hot reloads in development.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function createClient(): PrismaClient {
  const { DATABASE_URL, DATABASE_CA_CERT } = env();
  const adapter = new PrismaPg({
    connectionString: DATABASE_URL,
    ssl: databaseTls(DATABASE_URL, DATABASE_CA_CERT),
  });
  return new PrismaClient({ adapter });
}

export function db(): PrismaClient {
  if (!globalForPrisma.prisma) {
    globalForPrisma.prisma = createClient();
  }
  return globalForPrisma.prisma;
}

/** A transaction-scoped client, as passed to `db().$transaction(async (tx) => …)`. */
export type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
/** Repositories accept either the root client or a transaction client. */
export type DbClient = PrismaClient | Tx;
