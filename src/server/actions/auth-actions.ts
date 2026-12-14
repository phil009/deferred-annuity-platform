"use server";

import { redirect } from "next/navigation";
import { safeRedirectPath } from "@/lib/safe-redirect";
import { signInSchema, signUpSchema } from "@/lib/validation/auth";
import { services } from "../container";
import { env } from "../env";
import { runAction, type ActionState } from "./action";

// Public actions: sign-up and sign-in need no prior session.

export async function signUpAction(_prev: ActionState<{ redirectTo: string | null }>, formData: FormData) {
  const result = await runAction(signUpSchema, formData, ({ email, password }) =>
    services.auth.signUp({ email, password, appUrl: env().APP_URL }),
  );
  if (result.status === "success" && result.data.redirectTo) {
    // Back to where they were heading (e.g. applying for a quoted plan), if it is a safe local path.
    redirect(safeRedirectPath(formData.get("next"), result.data.redirectTo));
  }
  return result;
}

export async function signInAction(_prev: ActionState<{ redirectTo: string }>, formData: FormData) {
  const result = await runAction(signInSchema, formData, ({ email, password }) =>
    services.auth.signIn({ email, password }),
  );
  if (result.status === "success") {
    redirect(safeRedirectPath(formData.get("next"), result.data.redirectTo));
  }
  return result;
}

export async function signOutAction() {
  await services.auth.signOut();
  redirect("/login");
}
