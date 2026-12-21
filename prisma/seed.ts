/**
 * Seed script: fictional demo data. Safe to run repeatedly (idempotent).
 *
 *   pnpm db:seed
 *
 * Seeds the demo users for each role, the guaranteed rate, two customers who are saving and
 * two who receive an income (one with a proof of life due, one suspended for missing it).
 * Histories are relative to today, so the demo stays fresh.
 * Adaeze is left without a profile so the KYC step of the buy flow can be shown.
 * All people and email addresses are fictional (.example is a reserved TLD).
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { createClient } from "@supabase/supabase-js";
import { createHmac } from "node:crypto";
import { priceQuote } from "../src/domain/annuity/engine";
import { ILLUSTRATIVE_MAKEHAM } from "../src/domain/annuity/mortality";
import { incomeAtPayoutStart } from "../src/domain/annuity/outlook";
import { addDays, addMonths, isoDateToUtc, todayInLagos, type IsoDate } from "../src/domain/calendar";
import { monthlyDueDates } from "../src/domain/contributions/schedule";
import { payoutKey, payoutsDue } from "../src/domain/payouts/schedule";
import { CHECK_INTERVAL_MONTHS, GRACE_DAYS } from "../src/domain/proof-of-life/schedule";
import { MOCK_PAYOUT_ACCOUNTS } from "../src/server/payments/mock-tokens";
import { databaseTls, isLocalDatabase } from "../src/server/database-connection";
import { PrismaClient, type Prisma, type Role } from "../src/generated/prisma/client";

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} must be set to run the seed.`);
  return v;
}

const databaseUrl = required("DATABASE_URL");
// The demo accounts share one password and include an admin, so they must never reach production.
if (!isLocalDatabase(databaseUrl) && process.env.SEED_TARGET !== "staging") {
  throw new Error("Refusing to seed a hosted database. For staging only, set SEED_TARGET=staging.");
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: databaseUrl,
    ssl: databaseTls(databaseUrl, process.env.DATABASE_CA_CERT),
  }),
});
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
  { email: "ibrahim.musa@mail.example", role: "CUSTOMER" },
  { email: "grace.etim@mail.example", role: "CUSTOMER" },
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
  payoutStartDate: (today: IsoDate) => IsoDate;
  beneficiaries: { fullName: string; relationship: string; phone: string | null; shareBps: number }[];
  /** How the history looks: which monthly due dates (counted from the newest, 0 = latest) went wrong. */
  missedAgo?: number;
  latestFailed?: boolean;
  /** Set once income has started: whether the first proof of life is due now, or was missed. */
  proofOfLife?: "DUE" | "MISSED";
}

const firstOfMonth = (day: IsoDate): IsoDate => `${day.slice(0, 7)}-01`;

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
    payoutStartDate: () => "2043-10-01",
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
    payoutStartDate: () => "2050-03-01",
    beneficiaries: [{ fullName: "Kemi Ojo", relationship: "Sibling", phone: "08145678901", shareBps: 10_000 }],
  },
  {
    email: "ibrahim.musa@mail.example",
    customer: {
      fullName: "Ibrahim Musa",
      dateOfBirth: "1961-04-18",
      phone: "08056781234",
      addressLine: "15 Ahmadu Bello Way",
      city: "Kaduna",
      state: "Kaduna",
      nin: "45678901234",
    },
    policyNumber: "LCA-5FJT-W3VB",
    monthsAgo: 48,
    lumpSumMinor: 20_000_000_00,
    monthlyContributionMinor: 0,
    contributionDay: () => 1,
    // Five months of income so far, so the six-month check is open and due next month.
    payoutStartDate: (today) => addMonths(firstOfMonth(today), -5),
    beneficiaries: [{ fullName: "Halima Musa", relationship: "Spouse", phone: "08067812345", shareBps: 10_000 }],
    proofOfLife: "DUE",
  },
  {
    email: "grace.etim@mail.example",
    customer: {
      fullName: "Grace Etim",
      dateOfBirth: "1958-11-30",
      phone: "07034561278",
      addressLine: "3 Marian Road",
      city: "Calabar",
      state: "Cross River",
      nin: "56789012345",
    },
    policyNumber: "LCA-9XRC-4KDM",
    monthsAgo: 60,
    lumpSumMinor: 12_000_000_00,
    monthlyContributionMinor: 0,
    contributionDay: () => 1,
    // The first check was missed and its grace period has ended, so several months are being held.
    payoutStartDate: (today) => addMonths(firstOfMonth(today), -10),
    beneficiaries: [{ fullName: "Samuel Etim", relationship: "Child", phone: null, shareBps: 10_000 }],
    proofOfLife: "MISSED",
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
    const payoutStartDate = demo.payoutStartDate(today);
    const quote = priceQuote(
      {
        valuationDate: activatedOn,
        dateOfBirth: demo.customer.dateOfBirth,
        lumpSumMinor: demo.lumpSumMinor,
        monthlyContributionMinor: demo.monthlyContributionMinor,
        payoutStartDate,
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
          payoutStartDate: isoDateToUtc(payoutStartDate),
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
          payoutStartDate: isoDateToUtc(payoutStartDate),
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
      if (demo.monthlyContributionMinor > 0) {
        const key = `contribution:${policy.id}:${activatedOn.slice(0, 7)}`;
        rows.push({
          policyId: policy.id,
          type: "MONTHLY",
          amountMinor: BigInt(demo.monthlyContributionMinor),
          dueDate: isoDateToUtc(activatedOn),
          status: "PAID",
          attemptCount: 1,
          idempotencyKey: key,
          providerReference: ref(key),
          paidAt: activatedAt,
        });
      }

      const due =
        demo.monthlyContributionMinor > 0
          ? monthlyDueDates({ activatedOn, contributionDay, payoutStartDate }, { until: today })
          : [];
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

      if (demo.proofOfLife) {
        // Income: fixed on the start date, then paid each month until today or until it was suspended.
        const { fundMinor, monthlyIncomeMinor } = incomeAtPayoutStart(
          {
            activatedOn,
            lumpSumMinor: demo.lumpSumMinor,
            monthlyContributionMinor: demo.monthlyContributionMinor,
            contributionDay,
            guaranteedRateBps: rate.guaranteedRateBps,
            incomeEscalationBps: 0,
            payoutStartDate,
            dateOfBirth: demo.customer.dateOfBirth,
          },
          [{ paidOn: activatedOn, amountMinor: demo.lumpSumMinor }],
          ILLUSTRATIVE_MAKEHAM,
        );
        const income = {
          firstPaymentDate: payoutStartDate,
          monthlyAmountMinor: monthlyIncomeMinor,
          incomeEscalationBps: 0,
        };
        const dueDate = addMonths(payoutStartDate, CHECK_INTERVAL_MONTHS);
        const graceEndsOn = addDays(dueDate, GRACE_DAYS);
        const suspended = demo.proofOfLife === "MISSED";
        const startedAt = collectedAt(payoutStartDate);
        const suspendedAt = collectedAt(addDays(graceEndsOn, 1));

        await tx.payoutSchedule.create({
          data: {
            policyId: policy.id,
            fundAtPayoutStartMinor: BigInt(fundMinor),
            monthlyAmountMinor: BigInt(monthlyIncomeMinor),
            firstPaymentDate: isoDateToUtc(payoutStartDate),
            mortalityTable: ILLUSTRATIVE_MAKEHAM.name,
            createdAt: startedAt,
          },
        });
        await tx.payout.createMany({
          data: payoutsDue(income, suspended ? graceEndsOn : today).map(({ periodStart, amountMinor }) => {
            const key = payoutKey(policy.id, periodStart);
            return {
              policyId: policy.id,
              periodStart: isoDateToUtc(periodStart),
              amountMinor: BigInt(amountMinor),
              idempotencyKey: key,
              status: "PAID" as const,
              attemptCount: 1,
              providerReference: ref(key),
              paidAt: collectedAt(periodStart),
            };
          }),
        });
        await tx.proofOfLifeCheck.create({
          data: {
            policyId: policy.id,
            dueDate: isoDateToUtc(dueDate),
            graceEndsOn: isoDateToUtc(graceEndsOn),
            status: demo.proofOfLife,
            reminderSentAt: suspended ? collectedAt(dueDate) : null,
          },
        });

        const steps = [
          {
            from: "ACTIVE_ACCUMULATING" as const,
            to: "PAYOUT_ACTIVE" as const,
            reason: "Payout start date reached",
            action: "policy.payout_started",
            at: startedAt,
          },
          ...(suspended
            ? [
                {
                  from: "PAYOUT_ACTIVE" as const,
                  to: "PAYOUT_SUSPENDED" as const,
                  reason: `Proof of life due ${dueDate} was not received`,
                  action: "policy.payouts_suspended",
                  at: suspendedAt,
                },
              ]
            : []),
        ];
        for (const { from, to, reason, action, at } of steps) {
          await tx.policyStatusHistory.create({
            data: { policyId: policy.id, fromStatus: from, toStatus: to, reason, createdAt: at },
          });
          await tx.auditLog.create({
            data: {
              action,
              entityType: "policy",
              entityId: policy.id,
              metadata: { from, to, seeded: true },
              createdAt: at,
            },
          });
        }
        await tx.policy.update({
          where: { id: policy.id },
          data: {
            status: steps.at(-1)!.to,
            version: { increment: steps.length },
            payoutStartedAt: startedAt,
            payoutAccountToken: MOCK_PAYOUT_ACCOUNTS.valid,
          },
        });
        await tx.notification.create({
          data: suspended
            ? {
                userId: user.id,
                type: "payout.suspended",
                title: "Your income is paused",
                body: `We did not receive your proof of life for policy ${demo.policyNumber}. Upload it on your policy page: once approved, payments restart and we pay every month you missed.`,
                createdAt: suspendedAt,
              }
            : {
                userId: user.id,
                type: "proof_of_life.due",
                title: "Proof of life needed",
                body: `To keep your income from policy ${demo.policyNumber} flowing, please upload a selfie or an ID document on your policy page.`,
              },
        });
      }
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
