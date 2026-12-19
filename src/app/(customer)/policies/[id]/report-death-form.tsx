"use client";

import { useActionState } from "react";
import { Alert, Button, Field } from "@/components/ui";
import { reportDeathAction } from "@/server/actions/operations-actions";

export function ReportDeathForm(props: { policyId: string; policyNumber: string; today: string }) {
  const [state, action, pending] = useActionState(reportDeathAction, { status: "idle" });
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  return (
    <form action={action} className="max-w-md space-y-4" aria-label="Report a death">
      <input type="hidden" name="policyId" value={props.policyId} />
      <Field
        label="Date of death"
        name="dateOfDeath"
        type="date"
        max={props.today}
        required
        errors={errors?.dateOfDeath}
      />
      <Field
        label={`Type ${props.policyNumber} to confirm`}
        name="confirmPolicyNumber"
        autoComplete="off"
        required
        errors={errors?.confirmPolicyNumber}
      />
      {state.status === "error" && !errors && <Alert tone="error">{state.message}</Alert>}
      <Button type="submit" variant="danger" disabled={pending}>
        {pending ? "Ending the policy…" : "Report death and end policy"}
      </Button>
    </form>
  );
}
