-- CreateEnum
CREATE TYPE "role" AS ENUM ('CUSTOMER', 'OPERATIONS_OFFICER', 'ADMIN');

-- CreateEnum
CREATE TYPE "kyc_status" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "policy_status" AS ENUM ('QUOTED', 'PENDING_PAYMENT', 'ACTIVE_ACCUMULATING', 'PAYOUT_ACTIVE', 'PAYOUT_SUSPENDED', 'TERMINATED');

-- CreateEnum
CREATE TYPE "termination_reason" AS ENUM ('DEATH', 'CANCELLED_UNPAID');

-- CreateEnum
CREATE TYPE "contribution_type" AS ENUM ('LUMP_SUM', 'MONTHLY');

-- CreateEnum
CREATE TYPE "contribution_status" AS ENUM ('SCHEDULED', 'PROCESSING', 'PAID', 'FAILED', 'MISSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "payout_status" AS ENUM ('PENDING', 'PROCESSING', 'PAID', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "proof_of_life_status" AS ENUM ('DUE', 'SUBMITTED', 'APPROVED', 'REJECTED', 'MISSED');

-- CreateEnum
CREATE TYPE "document_type" AS ENUM ('SELFIE', 'ID_DOCUMENT', 'DEATH_CERTIFICATE');

-- CreateEnum
CREATE TYPE "job_status" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'DEAD');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "role" "role" NOT NULL DEFAULT 'CUSTOMER',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customers" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "full_name" TEXT NOT NULL,
    "date_of_birth" DATE NOT NULL,
    "phone" TEXT NOT NULL,
    "address_line" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "nin_hash" TEXT NOT NULL,
    "nin_last4" CHAR(4) NOT NULL,
    "kyc_status" "kyc_status" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rates" (
    "id" UUID NOT NULL,
    "product_code" TEXT NOT NULL,
    "guaranteed_rate_bps" INTEGER NOT NULL,
    "effective_from" TIMESTAMPTZ(3) NOT NULL,
    "effective_to" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quotes" (
    "id" UUID NOT NULL,
    "customer_id" UUID,
    "date_of_birth" DATE NOT NULL,
    "lump_sum_minor" BIGINT NOT NULL,
    "monthly_contribution_minor" BIGINT NOT NULL,
    "payout_start_date" DATE NOT NULL,
    "guaranteed_rate_bps" INTEGER NOT NULL,
    "income_escalation_bps" INTEGER NOT NULL DEFAULT 0,
    "projected_fund_minor" BIGINT NOT NULL,
    "projected_monthly_income_minor" BIGINT NOT NULL,
    "mortality_table" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quotes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "policies" (
    "id" UUID NOT NULL,
    "policy_number" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "quote_id" UUID,
    "product_type" TEXT NOT NULL DEFAULT 'DEFERRED_ANNUITY',
    "status" "policy_status" NOT NULL DEFAULT 'QUOTED',
    "lump_sum_minor" BIGINT NOT NULL,
    "monthly_contribution_minor" BIGINT NOT NULL,
    "guaranteed_rate_bps" INTEGER NOT NULL,
    "income_escalation_bps" INTEGER NOT NULL DEFAULT 0,
    "payout_start_date" DATE NOT NULL,
    "contribution_day" INTEGER NOT NULL,
    "activated_at" TIMESTAMPTZ(3),
    "payout_started_at" TIMESTAMPTZ(3),
    "terminated_at" TIMESTAMPTZ(3),
    "termination_reason" "termination_reason",
    "date_of_death" DATE,
    "death_reported_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "policy_status_history" (
    "id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "from_status" "policy_status",
    "to_status" "policy_status" NOT NULL,
    "reason" TEXT NOT NULL,
    "actor_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "policy_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "beneficiaries" (
    "id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "full_name" TEXT NOT NULL,
    "relationship" TEXT NOT NULL,
    "phone" TEXT,
    "share_bps" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "beneficiaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contributions" (
    "id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "type" "contribution_type" NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "due_date" DATE NOT NULL,
    "status" "contribution_status" NOT NULL DEFAULT 'SCHEDULED',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3),
    "idempotency_key" TEXT NOT NULL,
    "provider_reference" TEXT,
    "failure_reason" TEXT,
    "paid_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "contributions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout_schedules" (
    "id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "fund_at_payout_start_minor" BIGINT NOT NULL,
    "monthly_amount_minor" BIGINT NOT NULL,
    "income_escalation_bps" INTEGER NOT NULL DEFAULT 0,
    "frequency" TEXT NOT NULL DEFAULT 'MONTHLY',
    "first_payment_date" DATE NOT NULL,
    "mortality_table" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payout_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payouts" (
    "id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "claim_id" UUID,
    "period_start" DATE NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "status" "payout_status" NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "provider_reference" TEXT,
    "failure_reason" TEXT,
    "paid_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "proof_of_life_checks" (
    "id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "due_date" DATE NOT NULL,
    "grace_ends_on" DATE NOT NULL,
    "status" "proof_of_life_status" NOT NULL DEFAULT 'DUE',
    "submitted_at" TIMESTAMPTZ(3),
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "review_note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "proof_of_life_checks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "policy_id" UUID,
    "proof_of_life_check_id" UUID,
    "type" "document_type" NOT NULL,
    "storage_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" UUID NOT NULL,
    "actor_id" UUID,
    "actor_role" "role",
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "domain_events" (
    "id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(3),

    CONSTRAINT "domain_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobs" (
    "id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "status" "job_status" NOT NULL DEFAULT 'PENDING',
    "run_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "dedupe_key" TEXT,
    "locked_at" TIMESTAMPTZ(3),
    "locked_by" TEXT,
    "last_error" TEXT,
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "read_at" TIMESTAMPTZ(3),
    "emailed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "customers_user_id_key" ON "customers"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "customers_nin_hash_key" ON "customers"("nin_hash");

-- CreateIndex
CREATE INDEX "rates_product_code_effective_from_idx" ON "rates"("product_code", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "policies_policy_number_key" ON "policies"("policy_number");

-- CreateIndex
CREATE UNIQUE INDEX "policies_quote_id_key" ON "policies"("quote_id");

-- CreateIndex
CREATE INDEX "policies_customer_id_idx" ON "policies"("customer_id");

-- CreateIndex
CREATE INDEX "policies_status_idx" ON "policies"("status");

-- CreateIndex
CREATE INDEX "policy_status_history_policy_id_created_at_idx" ON "policy_status_history"("policy_id", "created_at");

-- CreateIndex
CREATE INDEX "beneficiaries_policy_id_idx" ON "beneficiaries"("policy_id");

-- CreateIndex
CREATE UNIQUE INDEX "contributions_idempotency_key_key" ON "contributions"("idempotency_key");

-- CreateIndex
CREATE INDEX "contributions_status_next_attempt_at_idx" ON "contributions"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "contributions_policy_id_due_date_idx" ON "contributions"("policy_id", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "payout_schedules_policy_id_key" ON "payout_schedules"("policy_id");

-- CreateIndex
CREATE UNIQUE INDEX "payouts_idempotency_key_key" ON "payouts"("idempotency_key");

-- CreateIndex
CREATE INDEX "payouts_status_idx" ON "payouts"("status");

-- CreateIndex
CREATE UNIQUE INDEX "payouts_policy_id_period_start_key" ON "payouts"("policy_id", "period_start");

-- CreateIndex
CREATE INDEX "proof_of_life_checks_status_grace_ends_on_idx" ON "proof_of_life_checks"("status", "grace_ends_on");

-- CreateIndex
CREATE UNIQUE INDEX "proof_of_life_checks_policy_id_due_date_key" ON "proof_of_life_checks"("policy_id", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "documents_storage_key_key" ON "documents"("storage_key");

-- CreateIndex
CREATE INDEX "documents_proof_of_life_check_id_idx" ON "documents"("proof_of_life_check_id");

-- CreateIndex
CREATE INDEX "audit_log_entity_type_entity_id_idx" ON "audit_log"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_log_actor_id_idx" ON "audit_log"("actor_id");

-- CreateIndex
CREATE INDEX "audit_log_created_at_idx" ON "audit_log"("created_at");

-- CreateIndex
CREATE INDEX "domain_events_published_at_idx" ON "domain_events"("published_at");

-- CreateIndex
CREATE INDEX "domain_events_aggregate_type_aggregate_id_idx" ON "domain_events"("aggregate_type", "aggregate_id");

-- CreateIndex
CREATE UNIQUE INDEX "jobs_dedupe_key_key" ON "jobs"("dedupe_key");

-- CreateIndex
CREATE INDEX "jobs_status_run_at_idx" ON "jobs"("status", "run_at");

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_idx" ON "notifications"("user_id", "read_at");

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policies" ADD CONSTRAINT "policies_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policies" ADD CONSTRAINT "policies_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quotes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policies" ADD CONSTRAINT "policies_death_reported_by_id_fkey" FOREIGN KEY ("death_reported_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy_status_history" ADD CONSTRAINT "policy_status_history_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "policies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy_status_history" ADD CONSTRAINT "policy_status_history_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "beneficiaries" ADD CONSTRAINT "beneficiaries_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contributions" ADD CONSTRAINT "contributions_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "policies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_schedules" ADD CONSTRAINT "payout_schedules_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "policies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "policies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proof_of_life_checks" ADD CONSTRAINT "proof_of_life_checks_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "policies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proof_of_life_checks" ADD CONSTRAINT "proof_of_life_checks_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "policies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_proof_of_life_check_id_fkey" FOREIGN KEY ("proof_of_life_check_id") REFERENCES "proof_of_life_checks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ═════════════════════════════════════════════════════════════════════════════
-- Hand-written security hardening (not generated by Prisma)
-- ═════════════════════════════════════════════════════════════════════════════

-- 1. Row level security: deny-all.
-- The app talks to Postgres only through Prisma, as the table owner, which bypasses RLS.
-- Supabase also exposes the public schema over its REST API to the `anon` and
-- `authenticated` roles; with RLS on and no policies, those roles can read nothing.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;

-- 2. Belt and braces: remove the API roles' privileges entirely.
-- Guarded because plain Postgres (e.g. the CI service container) has no Supabase roles.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON ALL TABLES    IN SCHEMA public FROM anon, authenticated;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES    FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
  END IF;
END $$;

-- 3. Append-only history. Audit entries and status history can be inserted, never changed or removed.
CREATE OR REPLACE FUNCTION public.reject_modification() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE ON public.audit_log
  FOR EACH ROW EXECUTE FUNCTION public.reject_modification();
CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON public.audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION public.reject_modification();

CREATE TRIGGER policy_status_history_append_only
  BEFORE UPDATE OR DELETE ON public.policy_status_history
  FOR EACH ROW EXECUTE FUNCTION public.reject_modification();
CREATE TRIGGER policy_status_history_no_truncate
  BEFORE TRUNCATE ON public.policy_status_history
  FOR EACH STATEMENT EXECUTE FUNCTION public.reject_modification();

-- 4. Domain invariants as CHECK constraints: the last line of defence if application validation is bypassed.
ALTER TABLE public.rates
  ADD CONSTRAINT rates_rate_range CHECK (guaranteed_rate_bps BETWEEN 0 AND 5000),
  ADD CONSTRAINT rates_effective_window CHECK (effective_to IS NULL OR effective_to > effective_from);

ALTER TABLE public.quotes
  ADD CONSTRAINT quotes_amounts_non_negative CHECK (lump_sum_minor >= 0 AND monthly_contribution_minor >= 0),
  ADD CONSTRAINT quotes_some_contribution CHECK (lump_sum_minor > 0 OR monthly_contribution_minor > 0),
  ADD CONSTRAINT quotes_escalation_range CHECK (income_escalation_bps BETWEEN 0 AND 1000);

ALTER TABLE public.policies
  ADD CONSTRAINT policies_amounts_non_negative CHECK (lump_sum_minor >= 0 AND monthly_contribution_minor >= 0),
  ADD CONSTRAINT policies_some_contribution CHECK (lump_sum_minor > 0 OR monthly_contribution_minor > 0),
  ADD CONSTRAINT policies_rate_range CHECK (guaranteed_rate_bps BETWEEN 0 AND 5000),
  ADD CONSTRAINT policies_escalation_range CHECK (income_escalation_bps BETWEEN 0 AND 1000),
  ADD CONSTRAINT policies_contribution_day CHECK (contribution_day BETWEEN 1 AND 28),
  ADD CONSTRAINT policies_terminated_consistent CHECK (
    (status = 'TERMINATED') = (terminated_at IS NOT NULL AND termination_reason IS NOT NULL)
  ),
  ADD CONSTRAINT policies_death_recorded CHECK (
    termination_reason IS DISTINCT FROM 'DEATH' OR (date_of_death IS NOT NULL AND death_reported_by_id IS NOT NULL)
  );

ALTER TABLE public.beneficiaries
  ADD CONSTRAINT beneficiaries_share_range CHECK (share_bps BETWEEN 1 AND 10000);

ALTER TABLE public.contributions
  ADD CONSTRAINT contributions_amount_positive CHECK (amount_minor > 0),
  ADD CONSTRAINT contributions_attempts_non_negative CHECK (attempt_count >= 0);

ALTER TABLE public.payout_schedules
  ADD CONSTRAINT payout_schedules_amounts_positive CHECK (monthly_amount_minor > 0 AND fund_at_payout_start_minor > 0);

ALTER TABLE public.payouts
  ADD CONSTRAINT payouts_amount_positive CHECK (amount_minor > 0),
  ADD CONSTRAINT payouts_period_is_month_start CHECK (EXTRACT(DAY FROM period_start) = 1),
  ADD CONSTRAINT payouts_paid_consistent CHECK ((status = 'PAID') = (paid_at IS NOT NULL));

ALTER TABLE public.proof_of_life_checks
  ADD CONSTRAINT proof_of_life_grace_after_due CHECK (grace_ends_on >= due_date);

ALTER TABLE public.documents
  ADD CONSTRAINT documents_size_range CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  ADD CONSTRAINT documents_mime_allowed CHECK (mime_type IN ('image/png', 'image/jpeg', 'application/pdf'));

ALTER TABLE public.jobs
  ADD CONSTRAINT jobs_attempts_range CHECK (attempts >= 0 AND attempts <= max_attempts);
