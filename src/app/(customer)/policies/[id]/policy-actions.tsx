"use client";

import { useActionState } from "react";
import { Alert, Button } from "@/components/ui";
import { acceptQuoteAction, payInitialAction } from "@/server/actions/purchase-actions";
import { MOCK_TOKENS } from "@/server/payments/mock-tokens";

export function AcceptQuoteForm({ policyId }: { policyId: string }) {
  const [state, action, pending] = useActionState(acceptQuoteAction, { status: "idle" });
  return (
    <form action={action} className="space-y-3">
      {state.status === "error" && <Alert tone="error">{state.message}</Alert>}
      <input type="hidden" name="policyId" value={policyId} />
      <Button type="submit" disabled={pending}>
        {pending ? "Accepting…" : "Accept quote and continue to payment"}
      </Button>
    </form>
  );
}

/**
 * A stand-in for a payment provider's hosted checkout. In production the customer would be
 * sent to the provider's page and come back with a token; card details never touch LifeCore.
 */
export function MockCheckout({ policyId, amountLabel }: { policyId: string; amountLabel: string }) {
  const [state, action, pending] = useActionState(payInitialAction, { status: "idle" });
  return (
    <form action={action} className="space-y-3 rounded-md border border-dashed border-slate-300 p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Simulated checkout (test mode)</p>
      {state.status === "error" && <Alert tone="error">{state.message}</Alert>}
      <input type="hidden" name="policyId" value={policyId} />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" name="paymentMethodToken" value={MOCK_TOKENS.success} disabled={pending}>
          {pending ? "Processing…" : `Pay ${amountLabel}`}
        </Button>
        <Button
          type="submit"
          name="paymentMethodToken"
          value={MOCK_TOKENS.declined}
          variant="secondary"
          disabled={pending}
        >
          Simulate a declined payment
        </Button>
      </div>
    </form>
  );
}
