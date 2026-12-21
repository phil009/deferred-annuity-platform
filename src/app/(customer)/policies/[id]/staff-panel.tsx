import Link from "next/link";
import { Card } from "@/components/ui";
import { formatNaira } from "@/domain/money";
import { STATUS_LABELS } from "@/domain/policy/status";
import type { CurrentUser } from "@/server/auth/guards";
import { services } from "@/server/container";
import type { DomainEventRecord } from "@/server/repositories/event-repository";
import type { PolicyRecord } from "@/server/repositories/policy-repository";
import { formatDate, Row } from "./format";
import { ReportDeathForm } from "./report-death-form";

const formatInstant = (at: Date) =>
  at.toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });

/** Staff only: the service checks that again, and records that the file was opened. */
export async function StaffPanel({ user, policy, today }: { user: CurrentUser; policy: PolicyRecord; today: string }) {
  const { customer, history, events, otherOpenPolicies } = await services.operations.policyFile(user, policy.id);

  return (
    <section aria-label="Staff view" className="space-y-6 border-t border-slate-200 pt-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl font-semibold text-slate-900">Staff view</h2>
        <Link
          href={`/ops/audit?policy=${encodeURIComponent(policy.policyNumber)}`}
          className="text-sm text-teal-700 underline"
        >
          Audit trail for this policy
        </Link>
      </div>

      {events.length > 0 && <ClaimCard policy={policy} events={events} />}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Customer">
          <dl className="text-sm">
            <Row label="Name" value={customer.fullName} />
            <Row label="Born" value={formatDate(customer.dateOfBirth)} />
            <Row label="Email" value={customer.email} />
            <Row label="Phone" value={customer.phone} />
            <Row label="Address" value={`${customer.addressLine}, ${customer.city}, ${customer.state}`} />
            <Row label="NIN" value={`Ends in ${customer.ninLast4}`} />
          </dl>
        </Card>
        <Card title="Status history">
          <ol className="space-y-3 text-sm">
            {history.map((step, i) => (
              <li key={i}>
                <p className="font-medium text-slate-900">{STATUS_LABELS[step.to]}</p>
                <p className="text-slate-600">{step.reason}</p>
                <p className="text-xs text-slate-500">
                  {formatInstant(step.at)} · {step.actorEmail ?? "System"}
                </p>
              </li>
            ))}
          </ol>
        </Card>
      </div>

      {policy.status !== "TERMINATED" && (
        <Card title="Report a death">
          <div className="mb-4 space-y-2 text-sm text-slate-600">
            <p>
              This ends the policy, stops its payments and raises a claim for the Claims System. It cannot be undone, so
              make sure the report is genuine first.
            </p>
            {otherOpenPolicies.length > 0 && (
              <p>
                It also ends this customer&apos;s other open {otherOpenPolicies.length === 1 ? "policy" : "policies"}:{" "}
                <strong>{otherOpenPolicies.map((p) => p.policyNumber).join(", ")}</strong>.
              </p>
            )}
          </div>
          <ReportDeathForm policyId={policy.id} policyNumber={policy.policyNumber} today={today} />
        </Card>
      )}
    </section>
  );
}

const CLAIM_FIGURES = [
  ["contributionsMinor", "Contributions paid in"],
  ["contributionsAfterDeathMinor", "Contributions taken after the death"],
  ["fundValueMinor", "Fund value on the date of death"],
  ["incomePaidMinor", "Income paid out"],
  ["incomeOwedMinor", "Income owed up to the death"],
  ["incomeOverpaidMinor", "Income paid after the death"],
] as const;

function ClaimCard({ policy, events }: { policy: PolicyRecord; events: DomainEventRecord[] }) {
  const claim = events.find((e) => e.type === "ClaimRaised");
  const settled = events.filter((e) => e.type === "PaymentSettledAfterTermination");
  return (
    <Card title="Claim raised">
      {claim && (
        <>
          <p className="mb-3 text-sm text-slate-600">
            Raised {formatInstant(claim.occurredAt)}.{" "}
            {claim.publishedAt
              ? `Delivered to the Claims System ${formatInstant(claim.publishedAt)}.`
              : claim.failedAt
                ? "The Claims System refused it. A developer needs to look at the audit log."
                : "Waiting to be delivered to the Claims System."}
          </p>
          <dl className="grid gap-x-6 text-sm sm:grid-cols-2">
            {policy.dateOfDeath && <Row label="Date of death" value={formatDate(policy.dateOfDeath)} />}
            {CLAIM_FIGURES.map(([key, label]) => {
              const amount = claim.payload[key];
              return typeof amount === "number" ? <Row key={key} label={label} value={formatNaira(amount)} /> : null;
            })}
            <Row label="Payments still in progress then" value={String(claim.payload.paymentsInFlight)} />
          </dl>
        </>
      )}
      {settled.map((e) => (
        <p key={e.id} className="mt-3 text-sm text-slate-600">
          {formatInstant(e.occurredAt)}: a {String(e.payload.kind)} of {formatNaira(Number(e.payload.amountMinor))} that
          was in progress {e.payload.outcome === "paid" ? "went through" : "failed"}. This was added for the Claims
          System.
        </p>
      ))}
    </Card>
  );
}
