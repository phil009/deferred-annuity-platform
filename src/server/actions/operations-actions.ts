"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentUser } from "../auth/session";
import { services } from "../container";
import { runAction, type ActionState } from "./action";

const reportDeathSchema = z.object({
  policyId: z.uuid(),
  dateOfDeath: z.string().max(10),
  confirmPolicyNumber: z.string().max(50),
});

/** The service checks the permission, the date and the confirmation. */
export async function reportDeathAction(
  _prev: ActionState<unknown>,
  formData: FormData,
): Promise<ActionState<unknown>> {
  const result = await runAction(reportDeathSchema, formData, async ({ policyId, ...report }) =>
    services.deaths.report(await getCurrentUser(), policyId, report),
  );
  if (result.status === "success") revalidatePath(`/policies/${formData.get("policyId")}`);
  return result;
}
