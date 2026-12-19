"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentUser } from "../auth/session";
import { services } from "../container";
import { MOCK_PAYOUT_ACCOUNTS } from "../payments/mock-tokens";
import { runAction, type ActionState } from "./action";

/**
 * Payout and proof-of-life forms. Permission and ownership checks are in the services,
 * which receive the current user; these actions parse input and refresh the page.
 */

const evidenceSchema = z.object({
  policyId: z.uuid(),
  checkId: z.uuid(),
  type: z.enum(["SELFIE", "ID_DOCUMENT"]),
  file: z.instanceof(File),
});

export async function submitEvidenceAction(
  _prev: ActionState<unknown>,
  formData: FormData,
): Promise<ActionState<unknown>> {
  const result = await runAction(evidenceSchema, formData, async ({ checkId, type, file }) =>
    // The file's name and declared type are ignored: the service looks at the bytes.
    services.proofOfLife.submit(await getCurrentUser(), checkId, {
      type,
      bytes: new Uint8Array(await file.arrayBuffer()),
    }),
  );
  if (result.status === "success") revalidatePath(`/policies/${formData.get("policyId")}`);
  return result;
}

// In production the token comes from the payout provider's account-linking page; only the mock's test accounts are accepted.
const payoutAccountSchema = z.object({
  policyId: z.uuid(),
  payoutAccountToken: z.enum([MOCK_PAYOUT_ACCOUNTS.valid, MOCK_PAYOUT_ACCOUNTS.closed]),
});

export async function changePayoutAccountAction(
  _prev: ActionState<unknown>,
  formData: FormData,
): Promise<ActionState<unknown>> {
  const result = await runAction(payoutAccountSchema, formData, async ({ policyId, payoutAccountToken }) =>
    services.payouts.changeAccount(await getCurrentUser(), policyId, payoutAccountToken),
  );
  if (result.status === "success") revalidatePath(`/policies/${formData.get("policyId")}`);
  return result.status === "success" ? { ...result, message: "Bank account updated." } : result;
}

const reviewSchema = z.object({
  checkId: z.uuid(),
  decision: z.enum(["approve", "reject"]),
  reason: z.string().max(300, "Keep the reason under 300 characters.").default(""),
});

export async function reviewEvidenceAction(
  _prev: ActionState<unknown>,
  formData: FormData,
): Promise<ActionState<unknown>> {
  const result = await runAction(reviewSchema, formData, async ({ checkId, decision, reason }) => {
    const user = await getCurrentUser();
    return decision === "approve"
      ? services.proofOfLife.approve(user, checkId)
      : services.proofOfLife.reject(user, checkId, reason);
  });
  if (result.status === "success") revalidatePath("/ops");
  return result;
}
