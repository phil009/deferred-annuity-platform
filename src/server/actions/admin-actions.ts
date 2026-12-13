"use server";

import { revalidatePath } from "next/cache";
import { changeRoleSchema } from "@/lib/validation/auth";
import { getCurrentUser } from "../auth/session";
import { services } from "../container";
import { runAction, type ActionState } from "./action";

export async function changeRoleAction(_prev: ActionState<unknown>, formData: FormData): Promise<ActionState<unknown>> {
  const result = await runAction(changeRoleSchema, formData, async (input) => {
    // The service checks the `user:manage` permission against this user.
    await services.userAdmin.changeRole(await getCurrentUser(), input);
    return undefined;
  });
  if (result.status === "success") revalidatePath("/admin");
  return result.status === "success" ? { ...result, message: "Role updated." } : result;
}
