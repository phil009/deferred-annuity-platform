/**
 * Seed script: fictional demo data. Safe to run repeatedly (idempotent).
 *
 *   pnpm db:seed
 *
 * Seeds the demo users for each role, the guaranteed rate, and two customers with live
 * policies and realistic contribution histories (relative to today, so the demo stays fresh).
 * Adaeze is left without a profile so the KYC step of the buy flow can be shown.
 * All people and email addresses are fictional (.example is a reserved TLD).
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { createClient } from "@supabase/supabase-js";
import { createHmac } from "node:crypto";
import { priceQuote } from "../src/domain/annuity/engine";
import { ILLUSTRATIVE_MAKEHAM } from "../src/domain/annuity/mortality";
import { addDays, addMonths, isoDateToUtc, todayInLagos, type IsoDate } from "../src/domain/calendar";
import { monthlyDueDates } from "../src/domain/contributions/schedule";
import { PrismaClient, type Prisma, type Role } from "../src/generated/prisma/client";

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

const ninSecret = () => required("NIN_HASH_SECRET");
/** 07:00 Lagos time on a calendar day, when the daily job collects. */
const collectedAt = (day: IsoDate) => new Date(`${day}T06:00:00Z`);

interface DemoPolicy {
  email: string;
  customer: {
    fullName: string;
    dateOfBirth: IsoDate;
    phone: string;
    addressLine: string;
    city: string;
    state: string;
    nin: string;
  };
  policyNumber: string;
  monthsAgo: number;
  lumpSumMinor: number;
  monthlyContributionMinor: number;
  contributionDay: (today: IsoDate) => number;
  payoutStartDate: IsoDate;
  beneficiaries: { fullName: string; relationship: string; phone: string | null; shareBps: number }[];
  /** How the history looks: which monthly due dates (counted from the newest, 0 = latest) went wrong. */
  missedAgo?: number;
  latestFailed?: boolean;
}

const DEMO_POLICIES: DemoPolicy[] = [
  {
    email: "emeka.adeyemi@mail.example",
    customer: {
      fullName: "Emeka Adeyemi",
      dateOfBirth: "1978-09-22",
      phone: "08023456789",
      addressLine: "7 Ring Road",
      city: "Ibadan",
      state: "Oyo",
      nin: "23456789012",
    },
    policyNumber: "LCA-7K3M-Q9PX",
    monthsAgo: 30,
    lumpSumMinor: 3_000_000_00,
    monthlyContributionMinor: 40_000_00,
    contributionDay: () => 10,
    payoutStartDate: "2043-10-01",
    beneficiaries: [
      { fullName: "Bisi Adeyemi", relationship: "Spouse", phone: "08034567890", shareBps: 6_000 },
      { fullName: "Tobi Adeyemi", relationship: "Child", phone: null, shareBps: 4_000 },
    ],
    missedAgo: 12,
    latestFailed: true,
  },
  {
    email: "funmilayo.ojo@mail.example",
    customer: {
      fullName: "Funmilayo Ojo",
      dateOfBirth: "1985-02-14",
      phone: "09087654321",
      addressLine: "22 Aminu Kano Crescent, Wuse 2",
      city: "Abuja",
      state: "FCT",
      nin: "34567890123",
    },
    policyNumber: "LCA-2HWD-8RTN",
    monthsAgo: 3,
    lumpSumMinor: 0,
    monthlyContributionMinor: 100_000_00,
    // Due two days from now, so running the daily job shows a reminder.
    contributionDay: (today) => Math.min(Number(addDays(today, 2).slice(8)), 28),
    payoutStartDate: "2050-03-01",
    beneficiaries: [{ fullName: "Kemi Ojo", relationship: "Sibling", phone: "08145678901", shareBps: 10_000 }],
  },
];

async function seedPolicies() {
  const today = todayInLagos(new Date());
  const rate = await prisma.rate.findFirstOrThrow({ where: { productCode: "DEFERRED_ANNUITY" } });

  for (const demo of DEMO_POLICIES) {
    const user = await prisma.user.findUniqueOrThrow({ where: { email: demo.email } });
    if (await prisma.customer.findUnique({ where: { userId: user.id } })) {
      console.log(`  ${demo.policyNumber} exists, skipped`);
      continue;
    }

    const activatedOn = addMonths(today, -demo.monthsAgo);
    const contributionDay = demo.contributionDay(today);
    const quote = priceQuote(
      {
        valuationDate: activatedOn,
        dateOfBirth: demo.customer.dateOfBirth,
        lumpSumMinor: demo.lumpSumMinor,
        monthlyContributionMinor: demo.monthlyContributionMinor,
        payoutStartDate: demo.payoutStartDate,
      },
      { guaranteedRateBps: rate.guaranteedRateBps, mortality: ILLUSTRATIVE_MAKEHAM },
    );
    if (!quote.ok) throw new Error(`demo plan ${demo.policyNumber} is invalid: ${JSON.stringify(quote.issues)}`);
    const activatedAt = collectedAt(activatedOn);

    await prisma.$transaction(async (tx) => {
      const { nin, ...details } = demo.customer;
      const customer = await tx.customer.create({
        data: {
          ...details,
          userId: user.id,
          dateOfBirth: isoDateToUtc(details.dateOfBirth),
          ninHash: createHmac("sha256", ninSecret()).update(nin).digest("hex"),
          ninLast4: nin.slice(-4),
          kycStatus: "VERIFIED",
          createdAt: activatedAt,
        },
      });
      const storedQuote = await tx.quote.create({
        data: {
          customerId: customer.id,
          dateOfBirth: isoDateToUtc(demo.customer.dateOfBirth),
          lumpSumMinor: BigInt(demo.lumpSumMinor),
          monthlyContributionMinor: BigInt(demo.monthlyContributionMinor),
          payoutStartDate: isoDateToUtc(demo.payoutStartDate),
          guaranteedRateBps: rate.guaranteedRateBps,
          projectedFundMinor: BigInt(quote.quote.projectedFundMinor),
          projectedMonthlyIncomeMinor: BigInt(quote.quote.projectedMonthlyIncomeMinor),
          mortalityTable: quote.quote.mortalityTable,
          expiresAt: new Date(activatedAt.getTime() + 30 * 86_400_000),
          createdAt: activatedAt,
        },
      });
      const policy = await tx.policy.create({
        data: {
          policyNumber: demo.policyNumber,
          customerId: customer.id,
          quoteId: storedQuote.id,
          status: "ACTIVE_ACCUMULATING",
          lumpSumMinor: BigInt(demo.lumpSumMinor),
          monthlyContributionMinor: BigInt(demo.monthlyContributionMinor),
          guaranteedRateBps: rate.guaranteedRateBps,
          payoutStartDate: isoDateToUtc(demo.payoutStartDate),
          contributionDay,
          activatedAt,
          paymentMethodToken: "tok_mock_success",
          version: 2,
          createdAt: activatedAt,
          beneficiaries: { create: demo.beneficiaries },
        },
      });
      await tx.policyStatusHistory.createMany({
        data: [
          {
            policyId: policy.id,
            fromStatus: null,
            toStatus: "QUOTED",
            reason: "Application submitted",
            actorId: user.id,
            createdAt: activatedAt,
          },
          {
            policyId: policy.id,
            fromStatus: "QUOTED",
            toStatus: "PENDING_PAYMENT",
            reason: "Quote accepted by customer",
            actorId: user.id,
            createdAt: activatedAt,
          },
          {
            policyId: policy.id,
            fromStatus: "PENDING_PAYMENT",
            toStatus: "ACTIVE_ACCUMULATING",
            reason: "First payment received",
            actorId: user.id,
            createdAt: activatedAt,
          },
        ],
      });

      // Contribution history: the first payment, then each month up to today.
      const rows: Prisma.ContributionCreateManyInput[] = [];
      const ref = (key: string) => `mock_seed_${createHmac("sha256", "seed").update(key).digest("hex").slice(0, 16)}`;
      if (demo.lumpSumMinor > 0) {
        const key = `contribution:${policy.id}:initial`;
        rows.push({
          policyId: policy.id,
          type: "LUMP_SUM",
          amountMinor: BigInt(demo.lumpSumMinor),
          dueDate: isoDateToUtc(activatedOn),
          status: "PAID",
          attemptCount: 1,
          idempotencyKey: key,
          providerReference: ref(key),
          paidAt: activatedAt,
        });
      }
      const firstKey = `contribution:${policy.id}:${activatedOn.slice(0, 7)}`;
      rows.push({
        policyId: policy.id,
        type: "MONTHLY",
        amountMinor: BigInt(demo.monthlyContributionMinor),
        dueDate: isoDateToUtc(activatedOn),
        status: "PAID",
        attemptCount: 1,
        idempotencyKey: firstKey,
        providerReference: ref(firstKey),
        paidAt: activatedAt,
      });

      const due = monthlyDueDates(
        { activatedOn, contributionDay, payoutStartDate: demo.payoutStartDate },
        { until: today },
      );
      due.forEach((dueDate, index) => {
        const ago = due.length - 1 - index;
        const key = `contribution:${policy.id}:${dueDate.slice(0, 7)}`;
        const base = {
          policyId: policy.id,
          type: "MONTHLY" as const,
          amountMinor: BigInt(demo.monthlyContributionMinor),
          dueDate: isoDateToUtc(dueDate),
          idempotencyKey: key,
        };
        if (ago === demo.missedAgo) {
          rows.push({ ...base, status: "MISSED", attemptCount: 4, failureReason: "Insufficient funds" });
        } else if (ago === 0 && demo.latestFailed) {
          rows.push({
            ...base,
            status: "FAILED",
            attemptCount: 1,
            failureReason: "Insufficient funds",
            nextAttemptAt: collectedAt(addDays(today, 1)),
          });
        } else {
          rows.push({
            ...base,
            status: "PAID",
            attemptCount: 1,
            providerReference: ref(key),
            paidAt: collectedAt(dueDate),
          });
        }
      });
      await tx.contribution.createMany({ data: rows });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorRole: "CUSTOMER",
          action: "policy.activated",
          entityType: "policy",
          entityId: policy.id,
          metadata: { from: "PENDING_PAYMENT", to: "ACTIVE_ACCUMULATING", seeded: true },
          createdAt: activatedAt,
        },
      });
      await tx.notification.create({
        data: {
          userId: user.id,
          type: "policy.activated",
          title: `Policy ${demo.policyNumber} is active`,
          body: "Welcome to LifeCore. Your plan is now growing at a guaranteed 8.00% a year.",
          createdAt: activatedAt,
          readAt: activatedAt,
        },
      });
      console.log(`  ${demo.policyNumber} for ${demo.email}: ${rows.length} contributions since ${activatedOn}`);
    });
  }
}

async function main() {
  console.log("Seeding users…");
  await seedUsers();
  console.log("Seeding rates…");
  await seedRates();
  console.log("Seeding customers and policies…");
  await seedPolicies();
  console.log("Done.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
