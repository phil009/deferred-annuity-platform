"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui";
import { changePaymentMethodAction, payNowAction } from "@/server/actions/contribution-actions";
import { MOCK_TOKENS } from "@/server/payments/mock-tokens";

export function PayNowButton({ contributionId, policyId }: { contributionId: string; policyId: string }) {
  const [state, action, pending] = useActionState(payNowAction, { status: "idle" });
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="contributionId" value={contributionId} />
      <input type="hidden" name="policyId" value={policyId} />
      <Button type="submit" disabled={pending} className="px-3 py-1 text-xs">
        {pending ? "Paying…" : "Pay now"}
      </Button>
      {state.status === "error" && (
        <span role="alert" className="text-xs text-red-600">
          {state.message}
        </span>
      )}
    </form>
  );
}

/**
 * Stand-in for the provider's hosted "update card" page: it hands back a token, never card details.
 * The two test cards let a reviewer see both the happy path and the retry path.
 */
export function PaymentMethodForm({ policyId }: { policyId: string }) {
  const [state, action, pending] = useActionState(changePaymentMethodAction, { status: "idle" });
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="policyId" value={policyId} />
      <p className="text-xs text-slate-500">Update payment method (simulated card page):</p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          name="paymentMethodToken"
          value={MOCK_TOKENS.success}
          variant="secondary"
          disabled={pending}
          className="px-3 py-1 text-xs"
        >
          Use test card 4242
        </Button>
        <Button
          type="submit"
          name="paymentMethodToken"
          value={MOCK_TOKENS.declined}
          variant="secondary"
          disabled={pending}
          className="px-3 py-1 text-xs"
        >
          Use test card 0002 (always declined)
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
