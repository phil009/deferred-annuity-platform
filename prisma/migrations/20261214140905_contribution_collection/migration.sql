-- AlterTable
ALTER TABLE "contributions" ADD COLUMN     "reminder_sent_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "policies" ADD COLUMN     "payment_method_token" TEXT;

-- CreateIndex
CREATE INDEX "contributions_status_due_date_idx" ON "contributions"("status", "due_date");
