/**
 * Seed script: fictional demo data. Safe to run repeatedly (idempotent).
 *
 *   pnpm db:seed
 *
 * Phase 1 seeds the demo users for each role. Later phases add customers,
 * policies, contributions, payouts and proof-of-life checks.
 * All people and email addresses are fictional (.example is a reserved TLD).
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { createClient } from "@supabase/supabase-js";
import { PrismaClient, type Role } from "../src/generated/prisma/client";

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} must be set to run the seed.`);
  return v;
}

if (process.env.VERCEL_ENV === "production") {
  throw new Error("Refusing to seed a production environment.");
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: required("DATABASE_URL") }) });
const supabase = createClient(required("NEXT_PUBLIC_SUPABASE_URL"), required("SUPABASE_SECRET_KEY"), {
  auth: { autoRefreshToken: false, persistSession: false },
});
const password = required("SEED_USER_PASSWORD");

const DEMO_USERS: { email: string; role: Role }[] = [
  { email: "admin@lifecore.example", role: "ADMIN" },
  { email: "ngozi.okafor@lifecore.example", role: "OPERATIONS_OFFICER" },
  { email: "tunde.bakare@lifecore.example", role: "OPERATIONS_OFFICER" },
  { email: "adaeze.nwosu@mail.example", role: "CUSTOMER" },
  { email: "emeka.adeyemi@mail.example", role: "CUSTOMER" },
  { email: "funmilayo.ojo@mail.example", role: "CUSTOMER" },
];

/** Creates the Supabase Auth user, or finds the existing one. */
async function ensureAuthUser(email: string): Promise<string> {
  const { data, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
  if (data.user) return data.user.id;
  if (error?.code !== "email_exists") throw error ?? new Error(`could not create ${email}`);

  for (let page = 1; ; page++) {
    const { data: list, error: listError } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (listError) throw listError;
    const found = list.users.find((u) => u.email === email);
    if (found) return found.id;
    if (list.users.length < 200) throw new Error(`${email} exists but was not found`);
  }
}

async function seedUsers() {
  for (const { email, role } of DEMO_USERS) {
    const id = await ensureAuthUser(email);
    await prisma.user.upsert({ where: { id }, create: { id, email, role }, update: { role } });
    console.log(`  ${role.padEnd(18)} ${email}`);
  }
}

async function seedRates() {
  const existing = await prisma.rate.findFirst({ where: { productCode: "DEFERRED_ANNUITY" } });
  if (existing) return;
  // Illustrative guaranteed rate: 8.00% a year.
  await prisma.rate.create({
    data: { productCode: "DEFERRED_ANNUITY", guaranteedRateBps: 800, effectiveFrom: new Date("2026-01-01T00:00:00Z") },
  });
  console.log("  rate DEFERRED_ANNUITY 8.00% from 2026-01-01");
}

async function main() {
  console.log("Seeding users…");
  await seedUsers();
  console.log("Seeding rates…");
  await seedRates();
  console.log("Done.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
