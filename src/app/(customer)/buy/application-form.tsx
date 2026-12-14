"use client";

import { startTransition, useActionState, type FormEvent } from "react";
import { ESCALATION_OPTIONS, SelectField } from "@/components/form-controls";
import { Alert, Button, Card, Field } from "@/components/ui";
import { NIGERIAN_STATES, RELATIONSHIPS } from "@/lib/validation/quote";
import { applyAction } from "@/server/actions/purchase-actions";

export interface PlanDefaults {
  lumpSum: string;
  monthlyContribution: string;
  payoutStartMonth: string;
  incomeEscalationBps: string;
}

const relationshipOptions = RELATIONSHIPS.map((r) => ({ value: r, label: r }));
const stateOptions = NIGERIAN_STATES.map((s) => ({ value: s, label: s === "FCT" ? "FCT (Abuja)" : s }));
const dayOptions = Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));

export function ApplicationForm(props: {
  defaults: PlanDefaults;
  needsKyc: boolean;
  profileName: string | null;
  escalationEnabled: boolean;
}) {
  const [state, action, pending] = useActionState(applyAction, { status: "idle" });
  const e = state.status === "error" ? (state.fieldErrors ?? {}) : {};

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    // Keeps the typed values if the server sends errors back (a form `action` would reset the form).
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => action(formData));
  }

  return (
    <form onSubmit={onSubmit} className="space-y-6" noValidate>
      {state.status === "error" && (
        <Alert tone="error">
          {state.message}
          {/* Rules checked against the stored date of birth have no field on this form. */}
          {!props.needsKyc && e.dateOfBirth?.length ? ` ${e.dateOfBirth[0]}` : null}
        </Alert>
      )}

      <Card title="1. Your plan">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Lump sum (₦)"
            name="lumpSum"
            inputMode="decimal"
            defaultValue={props.defaults.lumpSum}
            hint="Optional. Minimum ₦100,000."
            errors={e.lumpSum}
          />
          <Field
            label="Monthly contribution (₦)"
            name="monthlyContribution"
            inputMode="decimal"
            defaultValue={props.defaults.monthlyContribution}
            hint="Optional. Minimum ₦5,000."
            errors={e.monthlyContribution}
          />
          <Field
            label="Income starts"
            name="payoutStartMonth"
            type="month"
            required
            defaultValue={props.defaults.payoutStartMonth}
            errors={e.payoutStartMonth}
          />
          <SelectField
            label="Monthly collection day"
            name="contributionDay"
            options={dayOptions}
            defaultValue="1"
            hint="The day each month we collect your contribution."
            errors={e.contributionDay}
          />
          {props.escalationEnabled ? (
            <SelectField
              label="Income type"
              name="incomeEscalationBps"
              options={ESCALATION_OPTIONS}
              defaultValue={props.defaults.incomeEscalationBps}
              errors={e.incomeEscalationBps}
            />
          ) : (
            <input type="hidden" name="incomeEscalationBps" value="0" />
          )}
        </div>
      </Card>

      {props.needsKyc ? (
        <Card title="2. About you">
          <p className="mb-4 text-sm text-slate-600">
            We verify your identity with your National Identification Number (NIN). We keep only its last four digits.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Full name (as on your NIN record)"
              name="fullName"
              autoComplete="name"
              required
              errors={e.fullName}
            />
            <Field
              label="Date of birth"
              name="dateOfBirth"
              type="date"
              autoComplete="bday"
              required
              errors={e.dateOfBirth}
            />
            <Field
              label="Mobile number"
              name="phone"
              type="tel"
              autoComplete="tel"
              placeholder="08031234567"
              required
              errors={e.phone}
            />
            <Field
              label="NIN"
              name="nin"
              inputMode="numeric"
              autoComplete="off"
              maxLength={11}
              required
              errors={e.nin}
            />
            <Field
              label="Street address"
              name="addressLine"
              autoComplete="street-address"
              required
              errors={e.addressLine}
            />
            <Field label="City or town" name="city" autoComplete="address-level2" required errors={e.city} />
            <SelectField
              label="State"
              name="state"
              options={stateOptions}
              placeholder="Choose…"
              required
              errors={e.state}
            />
          </div>
        </Card>
      ) : (
        <Card title="2. About you">
          <p className="text-sm text-slate-600">
            Applying as <strong>{props.profileName}</strong>, using your verified identity details.
          </p>
        </Card>
      )}

      <Card title="3. Beneficiaries">
        <p className="mb-4 text-sm text-slate-600">
          Who should we contact if you die? Add one or two people; their shares must add up to 100%.
        </p>
        <fieldset className="grid gap-4 sm:grid-cols-4">
          <legend className="sr-only">First beneficiary</legend>
          <Field label="Full name" name="beneficiary1Name" required errors={e.beneficiary1Name} />
          <SelectField
            label="Relationship"
            name="beneficiary1Relationship"
            options={relationshipOptions}
            placeholder="Choose…"
            errors={e.beneficiary1Relationship}
          />
          <Field label="Mobile (optional)" name="beneficiary1Phone" type="tel" errors={e.beneficiary1Phone} />
          <Field
            label="Share (%)"
            name="beneficiary1Share"
            inputMode="numeric"
            defaultValue="100"
            errors={e.beneficiary1Share}
          />
        </fieldset>
        <fieldset className="mt-4 grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-4">
          <legend className="sr-only">Second beneficiary (optional)</legend>
          <Field label="Second beneficiary (optional)" name="beneficiary2Name" errors={e.beneficiary2Name} />
          <SelectField
            label="Relationship"
            name="beneficiary2Relationship"
            options={relationshipOptions}
            placeholder="—"
            errors={e.beneficiary2Relationship}
          />
          <Field label="Mobile (optional)" name="beneficiary2Phone" type="tel" errors={e.beneficiary2Phone} />
          <Field label="Share (%)" name="beneficiary2Share" inputMode="numeric" errors={e.beneficiary2Share} />
        </fieldset>
      </Card>

      <Card title="4. Declaration">
        <label className="flex items-start gap-3 text-sm text-slate-700">
          <input type="checkbox" name="declaration" className="mt-1" aria-describedby="declaration-error" />
          <span>
            The information I have given is true and complete. I understand my price is confirmed on the next page and
            nothing is charged until I accept it.
          </span>
        </label>
        {e.declaration?.length ? (
          <p id="declaration-error" className="mt-2 text-xs text-red-600">
            {e.declaration[0]}
          </p>
        ) : null}
      </Card>

      <Button type="submit" disabled={pending} className="w-full sm:w-auto">
        {pending ? "Checking your details…" : "See my confirmed price"}
      </Button>
    </form>
  );
}
