"use client";

import { useActionState } from "react";
import { Alert, Button, Field } from "@/components/ui";
import { signUpAction } from "@/server/actions/auth-actions";

export function SignUpForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState(signUpAction, { status: "idle" });
  const fieldErrors = state.status === "error" ? state.fieldErrors : undefined;

  if (state.status === "success" && state.data.redirectTo === null) {
    return <Alert tone="success">Check your email for a link to confirm your account, then sign in.</Alert>;
  }

  return (
    <form action={action} className="space-y-4" noValidate>
      {state.status === "error" && <Alert tone="error">{state.message}</Alert>}
      {next && <input type="hidden" name="next" value={next} />}
      <Field label="Email" name="email" type="email" autoComplete="email" required errors={fieldErrors?.email} />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        hint="At least 10 characters, with upper case, lower case and a number."
        errors={fieldErrors?.password}
      />
      <Field
        label="Confirm password"
        name="confirmPassword"
        type="password"
        autoComplete="new-password"
        required
        errors={fieldErrors?.confirmPassword}
      />
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Creating account…" : "Create account"}
      </Button>
    </form>
  );
}
