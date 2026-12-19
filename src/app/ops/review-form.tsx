"use client";

import { useActionState } from "react";
import { Button, Field } from "@/components/ui";
import { reviewEvidenceAction } from "@/server/actions/income-actions";

export function ReviewForm({ checkId, policyNumber }: { checkId: string; policyNumber: string }) {
  const [state, action, pending] = useActionState(reviewEvidenceAction, { status: "idle" });
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  return (
    <form action={action} className="space-y-3" aria-label={`Review ${policyNumber}`}>
      <input type="hidden" name="checkId" value={checkId} />
      <Field
        id={`reason-${checkId}`}
        label="Reason (needed to reject; the customer sees it)"
        name="reason"
        maxLength={300}
        errors={errors?.reason}
      />
      <div className="flex gap-2">
        <Button type="submit" name="decision" value="approve" disabled={pending}>
          Approve
        </Button>
        <Button type="submit" name="decision" value="reject" variant="secondary" disabled={pending}>
          Reject
        </Button>
      </div>
      {state.status === "error" && !errors && (
        <p role="alert" className="text-sm text-red-600">
          {state.message}
        </p>
      )}
    </form>
  );
}
