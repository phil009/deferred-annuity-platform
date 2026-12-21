-- Delivery of domain events to the Claims System (transactional outbox).

-- AlterTable
ALTER TABLE "domain_events" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "failed_at" TIMESTAMPTZ(3),
ADD COLUMN     "last_error" TEXT,
ADD COLUMN     "locked_until" TIMESTAMPTZ(3),
ADD COLUMN     "next_attempt_at" TIMESTAMPTZ(3);

-- Hand-written: Prisma cannot express a partial index. Covers only what still has to be sent.
CREATE INDEX "domain_events_undelivered_idx" ON "domain_events" ("occurred_at", "id")
  WHERE "published_at" IS NULL AND "failed_at" IS NULL;
