-- Hand-written: Prisma cannot express a generated column or a partial index.

-- Lets the audit viewer find everything about one policy with an index, whatever entity the entry
-- is about. Generated rather than backfilled: the append-only trigger (rightly) refuses UPDATEs.
ALTER TABLE "audit_log" ADD COLUMN "policy_id" TEXT GENERATED ALWAYS AS (
  CASE WHEN "entity_type" = 'policy' THEN "entity_id" ELSE "metadata" ->> 'policyId' END
) STORED;

-- CreateIndex
CREATE INDEX "audit_log_policy_id_created_at_idx" ON "audit_log"("policy_id", "created_at");

-- One claim per policy, whatever the application does.
CREATE UNIQUE INDEX "domain_events_one_claim_per_policy"
  ON "domain_events" ("aggregate_id") WHERE "type" = 'ClaimRaised';
