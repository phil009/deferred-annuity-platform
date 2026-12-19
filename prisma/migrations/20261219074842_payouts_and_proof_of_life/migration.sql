-- AlterTable
ALTER TABLE "payouts" ADD COLUMN     "next_attempt_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "policies" ADD COLUMN     "payout_account_token" TEXT;

-- AlterTable
ALTER TABLE "proof_of_life_checks" ADD COLUMN     "reminder_sent_at" TIMESTAMPTZ(3);
