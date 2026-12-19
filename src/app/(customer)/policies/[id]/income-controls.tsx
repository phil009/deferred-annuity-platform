"use client";

import { useActionState, useState } from "react";
import { SelectField } from "@/components/form-controls";
import { Alert, Button, Field } from "@/components/ui";
import { MAX_DOCUMENT_BYTES } from "@/domain/documents/file-type";
import { changePayoutAccountAction, submitEvidenceAction } from "@/server/actions/income-actions";
import { MOCK_PAYOUT_ACCOUNTS } from "@/server/payments/mock-tokens";

const EVIDENCE_TYPES = [
  { value: "SELFIE", label: "A selfie" },
  { value: "ID_DOCUMENT", label: "An ID document" },
] as const;

export function ProofOfLifeForm({ policyId, checkId }: { policyId: string; checkId: string }) {
  const [state, action, pending] = useActionState(submitEvidenceAction, { status: "idle" });
  // Checked here only to save a pointless upload. The server checks again, along with the file's real type.
  const [tooBig, setTooBig] = useState(false);
  const errors = state.status === "error" ? state.fieldErrors : undefined;

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="policyId" value={policyId} />
      <input type="hidden" name="checkId" value={checkId} />
      <SelectField label="What are you sending?" name="type" options={EVIDENCE_TYPES} errors={errors?.type} />
      <Field
        label="File"
        name="file"
        type="file"
        required
        accept="image/jpeg,image/png,application/pdf"
        hint="JPEG, PNG or PDF, up to 4 MB. Only you and our review team can see it."
        errors={tooBig ? ["The file must be 4 MB or smaller."] : errors?.file}
        onChange={(e) => setTooBig((e.target.files?.[0]?.size ?? 0) > MAX_DOCUMENT_BYTES)}
      />
      {state.status === "error" && !state.fieldErrors && <Alert tone="error">{state.message}</Alert>}
      <Button type="submit" disabled={pending || tooBig}>
        {pending ? "Uploading…" : "Send proof of life"}
      </Button>
    </form>
  );
}

/** Stand-in for a payout provider's account-linking page, with one account that works and one that does not. */
export function PayoutAccountForm({ policyId }: { policyId: string }) {
  const [state, action, pending] = useActionState(changePayoutAccountAction, { status: "idle" });
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="policyId" value={policyId} />
      <p className="text-xs text-slate-500">Update bank account (simulated account-linking page):</p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          name="payoutAccountToken"
          value={MOCK_PAYOUT_ACCOUNTS.valid}
          variant="secondary"
          disabled={pending}
          className="px-3 py-1 text-xs"
        >
          Use test account 6789
        </Button>
        <Button
          type="submit"
          name="payoutAccountToken"
          value={MOCK_PAYOUT_ACCOUNTS.closed}
          variant="secondary"
          disabled={pending}
          className="px-3 py-1 text-xs"
        >
          Use test account 0000 (closed)
        </Button>
      </div>
      {state.status === "error" && (
        <p role="alert" className="text-xs text-red-600">
          {state.message}
        </p>
      )}
      {state.status === "success" && (
        <p role="status" className="text-xs text-green-700">
          {state.message}
        </p>
      )}
    </form>
  );
}
