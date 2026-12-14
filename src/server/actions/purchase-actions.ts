"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { applicationSchema, kycSchema } from "@/lib/validation/quote";
import { getCurrentUser } from "../auth/session";
import { services } from "../container";
import { runAction, type ActionState } from "./action";

const policyIdSchema = z.object({ policyId: z.uuid() });

/**
 * Authorization lives in the services, which receive the current user and check
 * permissions and ownership themselves. These actions only parse input and route.
 */
export async function applyAction(_prev: ActionState<unknown>, formData: FormData): Promise<ActionState<unknown>> {
  // KYC fields are only on the form for a customer's first application.
  const needsKyc = formData.has("nin");
  const schema = needsKyc
    ? z.intersection(applicationSchema, kycSchema).transform((v) => ({
        plan: v.plan,
        beneficiaries: v.beneficiaries,
        kyc: {
          fullName: v.fullName,
          dateOfBirth: v.dateOfBirth,
          phone: v.phone,
          addressLine: v.addressLine,
          city: v.city,
          state: v.state,
          nin: v.nin,
        },
      }))
    : applicationSchema;

  const result = await runAction(schema, formData, async (input) =>
    services.purchase.submitApplication(await getCurrentUser(), input),
  );
  if (result.status !== "success") return result;
  redirect(`/policies/${result.data.id}`);
}

export async function acceptQuoteAction(
  _prev: ActionState<unknown>,
  formData: FormData,
): Promise<ActionState<unknown>> {
  const result = await runAction(policyIdSchema, formData, async ({ policyId }) =>
    services.purchase.acceptQuote(await getCurrentUser(), policyId),
  );
  if (result.status !== "success") return result;
  redirect(`/policies/${result.data.id}`);
}

const paySchema = policyIdSchema.extend({ paymentMethodToken: z.string().min(1).max(100) });

export async function payInitialAction(_prev: ActionState<unknown>, formData: FormData): Promise<ActionState<unknown>> {
  const result = await runAction(paySchema, formData, async ({ policyId, paymentMethodToken }) =>
    services.purchase.payInitial(await getCurrentUser(), policyId, paymentMethodToken),
  );
  if (result.status !== "success") return result;
  redirect(`/policies/${result.data.id}`);
}
