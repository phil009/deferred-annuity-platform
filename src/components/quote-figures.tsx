import { formatNaira } from "@/domain/money";
import { STATUS_LABELS, type PolicyStatus } from "@/domain/policy/status";

/** Presentational only: safe to render on the server or the client. */

export function Figure({ label, value, emphasis = false }: { label: string; value: string; emphasis?: boolean }) {
  return (
    <div className="rounded-md bg-slate-50 p-4">
      <dt className="text-xs uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className={`mt-1 font-semibold text-slate-900 ${emphasis ? "text-2xl text-teal-800" : "text-lg"}`}>
        {value}
      </dd>
    </div>
  );
}

export function QuoteFigures(props: {
  totalContributionsMinor?: number;
  projectedFundMinor: number;
  projectedMonthlyIncomeMinor: number;
  guaranteedRateBps: number;
  incomeEscalationBps: number;
}) {
  return (
    <dl className="grid gap-3 sm:grid-cols-2">
      <Figure label="Projected monthly income" value={formatNaira(props.projectedMonthlyIncomeMinor)} emphasis />
      <Figure
        label="Projected fund at payout start"
        value={formatNaira(props.projectedFundMinor, { wholeNaira: true })}
      />
      {props.totalContributionsMinor !== undefined && (
        <Figure label="Total you pay in" value={formatNaira(props.totalContributionsMinor, { wholeNaira: true })} />
      )}
      <Figure
        label="Guaranteed growth rate"
        value={`${(props.guaranteedRateBps / 100).toFixed(2)}% a year${
          props.incomeEscalationBps ? ` · income rises ${props.incomeEscalationBps / 100}% a year` : ""
        }`}
      />
    </dl>
  );
}

const BADGE: Record<PolicyStatus, string> = {
  QUOTED: "bg-sky-100 text-sky-800",
  PENDING_PAYMENT: "bg-amber-100 text-amber-800",
  ACTIVE_ACCUMULATING: "bg-green-100 text-green-800",
  PAYOUT_ACTIVE: "bg-teal-100 text-teal-800",
  PAYOUT_SUSPENDED: "bg-red-100 text-red-800",
  TERMINATED: "bg-slate-200 text-slate-700",
};

export function StatusBadge({ status }: { status: PolicyStatus }) {
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${BADGE[status]}`}>
      {STATUS_LABELS[status]}
    </span>
  );
}

export const ILLUSTRATION_NOTE =
  "Figures are projections based on the guaranteed rate and an illustrative mortality table. " +
  "The fund growth rate is guaranteed; the income shown is fixed when your income starts.";
