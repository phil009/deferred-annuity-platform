"use client";

import Link from "next/link";
import { useActionState, useState, startTransition, type FormEvent } from "react";
import { ESCALATION_OPTIONS, SelectField } from "@/components/form-controls";
import { ILLUSTRATION_NOTE, QuoteFigures } from "@/components/quote-figures";
import { Alert, Button, Card, Field } from "@/components/ui";
import { formatNaira } from "@/domain/money";
import { illustrateQuoteAction } from "@/server/actions/quote-actions";

type Values = Record<string, string>;

export function QuoteCalculator({ escalationEnabled }: { escalationEnabled: boolean }) {
  const [state, action, pending] = useActionState(illustrateQuoteAction, { status: "idle" });
  const [submitted, setSubmitted] = useState<Values | null>(null);
  const fieldErrors = state.status === "error" ? state.fieldErrors : undefined;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    // Submitting through a transition (rather than the form `action` prop) keeps what the
    // person typed in the fields after the result comes back.
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    setSubmitted(Object.fromEntries(formData) as Values);
    startTransition(() => action(formData));
  }

  const applyHref =
    state.status === "success" && submitted
      ? `/buy?${new URLSearchParams({
          lumpSum: submitted.lumpSum ?? "",
          monthlyContribution: submitted.monthlyContribution ?? "",
          payoutStartMonth: submitted.payoutStartMonth ?? "",
          incomeEscalationBps: submitted.incomeEscalationBps ?? "0",
        })}`
      : null;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Your plan">
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          {state.status === "error" && <Alert tone="error">{state.message}</Alert>}
          <Field
            label="Your age"
            name="age"
            type="number"
            inputMode="numeric"
            min={18}
            max={75}
            required
            errors={fieldErrors?.age}
          />
          <Field
            label="Lump sum (₦)"
            name="lumpSum"
            inputMode="decimal"
            placeholder="e.g. 5,000,000"
            hint="Optional. Minimum ₦100,000."
            errors={fieldErrors?.lumpSum}
          />
          <Field
            label="Monthly contribution (₦)"
            name="monthlyContribution"
            inputMode="decimal"
            placeholder="e.g. 50,000"
            hint="Optional. Minimum ₦5,000."
            errors={fieldErrors?.monthlyContribution}
          />
          <Field
            label="Income starts"
            name="payoutStartMonth"
            type="month"
            required
            hint="At least 12 months from now, between ages 50 and 85."
            errors={fieldErrors?.payoutStartMonth}
          />
          {escalationEnabled && (
            <SelectField
              label="Income type"
              name="incomeEscalationBps"
              options={ESCALATION_OPTIONS}
              defaultValue="0"
              hint="A rising income starts lower and increases every year."
              errors={fieldErrors?.incomeEscalationBps}
            />
          )}
          <Button type="submit" disabled={pending} className="w-full">
            {pending ? "Calculating…" : "Calculate"}
          </Button>
        </form>
      </Card>

      <div aria-live="polite">
        {state.status === "success" ? (
          <Card title="Your illustration">
            <div className="space-y-4">
              <QuoteFigures {...state.data} />
              <p className="text-sm text-slate-600">
                After {Math.floor(state.data.accumulationMonths / 12)} years and {state.data.accumulationMonths % 12}{" "}
                months of saving, your projected fund of{" "}
                {formatNaira(state.data.projectedFundMinor, { wholeNaira: true })} buys a monthly income for life from
                age {Math.floor(state.data.ageAtPayoutStart)}.
              </p>
              <p className="text-xs text-slate-500">{ILLUSTRATION_NOTE}</p>
              {applyHref && (
                <Link
                  href={applyHref}
                  className="inline-flex w-full items-center justify-center rounded-md bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800"
                >
                  Apply for this plan
                </Link>
              )}
            </div>
          </Card>
        ) : (
          <Card>
            <p className="text-sm text-slate-600">Enter your plan to see your projected fund and monthly income.</p>
          </Card>
        )}
      </div>
    </div>
  );
}
