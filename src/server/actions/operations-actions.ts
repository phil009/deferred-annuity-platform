"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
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
  if (result.status === "success") {
    revalidatePath(`/policies/${formData.get("policyId")}`);
    // Tell the Claims System now rather than at the next daily run. If this fails, the event stays
    // in the outbox and the daily run sends it.
    after(() =>
      services.eventDelivery.deliver().catch((e) => console.error("Delivering events to the Claims System failed", e)),
    );
  }
  return result;
}
