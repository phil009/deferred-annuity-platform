"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentUser } from "../auth/session";
import { services } from "../container";
import type { DailyRunSummary } from "../jobs/daily-run";
import { MOCK_TOKENS } from "../payments/mock-tokens";
import { runAction, type ActionState } from "./action";

/**
 * Authorization and ownership are checked in the services, which receive the current user.
 * These actions only parse input and refresh the page.
 */

const payNowSchema = z.object({ contributionId: z.uuid(), policyId: z.uuid() });

export async function payNowAction(_prev: ActionState<unknown>, formData: FormData): Promise<ActionState<unknown>> {
  const result = await runAction(payNowSchema, formData, async ({ contributionId }) =>
    services.contributions.payNow(await getCurrentUser(), contributionId),
  );
  revalidatePath(`/policies/${formData.get("policyId")}`);
  return result.status === "success" ? { ...result, message: "Payment received. Thank you." } : result;
}

// In production the token comes back from the provider's hosted card page; only the mock's test tokens are accepted here.
const paymentMethodSchema = z.object({
  policyId: z.uuid(),
  paymentMethodToken: z.enum([MOCK_TOKENS.success, MOCK_TOKENS.declined]),
});

export async function changePaymentMethodAction(
  _prev: ActionState<unknown>,
  formData: FormData,
): Promise<ActionState<unknown>> {
  const result = await runAction(paymentMethodSchema, formData, async ({ policyId, paymentMethodToken }) =>
    services.contributions.changePaymentMethod(await getCurrentUser(), policyId, paymentMethodToken),
  );
  if (result.status === "success") revalidatePath(`/policies/${formData.get("policyId")}`);
  return result.status === "success" ? { ...result, message: "Payment method updated." } : result;
}

export async function markNotificationsReadAction(): Promise<void> {
  await services.notifications.markAllRead(await getCurrentUser());
  revalidatePath("/dashboard");
}

export async function runDailyJobsAction(
  _prev: ActionState<DailyRunSummary>,
  formData: FormData,
): Promise<ActionState<DailyRunSummary>> {
  const result = await runAction(z.object({}), formData, async () =>
    // The service checks the `jobs:run` permission against this user.
    services.dailyRun.run({ actor: await getCurrentUser(), workerId: `admin-${randomUUID()}` }),
  );
  if (result.status === "success") revalidatePath("/admin");
  return result;
}
