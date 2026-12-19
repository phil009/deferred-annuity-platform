import { GrowthChart, type GrowthPoint } from "@/components/growth-chart";
import { Figure, ILLUSTRATION_NOTE } from "@/components/quote-figures";
import { Alert, Card } from "@/components/ui";
import { formatNaira } from "@/domain/money";
import type { ContributionStatus } from "@/server/repositories/contribution-repository";
import type { PolicyDetail } from "@/server/services/policy-service";
import { formatDate, Row } from "./format";
import { PaymentMethodForm, PayNowButton } from "./contribution-controls";
import { PayoutAccountForm } from "./income-controls";

const CONTRIBUTION_BADGE: Record<ContributionStatus, { label: string; className: string }> = {
  SCHEDULED: { label: "Scheduled", className: "bg-sky-100 text-sky-800" },
  PROCESSING: { label: "Processing", className: "bg-slate-100 text-slate-700" },
  PAID: { label: "Paid", className: "bg-green-100 text-green-800" },
  FAILED: { label: "Failed, will retry", className: "bg-amber-100 text-amber-800" },
  MISSED: { label: "Missed", className: "bg-red-100 text-red-800" },
  CANCELLED: { label: "Cancelled", className: "bg-slate-100 text-slate-600" },
};

/** The customer's view of a live policy: where it stands today and where it is heading. */
export function PolicyDashboard({ detail, isOwner }: { detail: PolicyDetail; isOwner: boolean }) {
  const { policy, contributions, payoutPreview, paymentMethod, payoutAccount, today } = detail;
  const outlook = detail.outlook!;
  const failed = contributions.filter((c) => c.status === "FAILED");
  const missed = contributions.filter((c) => c.status === "MISSED");
  const incomeChange = policy.quote
    ? outlook.projectedMonthlyIncomeMinor - policy.quote.projectedMonthlyIncomeMinor
    : 0;

  const points: GrowthPoint[] = [
    ...outlook.history.map((p) => ({ ...p, projected: false })),
    ...outlook.projection.slice(1).map((p) => ({ ...p, projected: true })),
  ];

  // Most recent first; future ones beyond the next scheduled collection are not created yet.
  const ledger = [...contributions].reverse().slice(0, 12);

  return (
    <div className="space-y-6">
      {policy.status === "ACTIVE_ACCUMULATING" && (
        <Alert tone="success">
          Your policy is active. Your fund grows at a guaranteed {(policy.guaranteedRateBps / 100).toFixed(2)}% a year
          until your income starts on {formatDate(policy.payoutStartDate)}.
        </Alert>
      )}
      {isOwner && failed.length > 0 && (
        <Alert tone="error">
          {failed.length === 1 ? "A contribution" : `${failed.length} contributions`} could not be collected. We will
          retry automatically, or you can pay now below.
        </Alert>
      )}

      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Figure label="Paid in so far" value={formatNaira(outlook.paidInMinor, { wholeNaira: true })} />
        <Figure label="Fund value today" value={formatNaira(outlook.fundValueMinor, { wholeNaira: true })} emphasis />
        <Figure
          label="Projected fund at payout"
          value={formatNaira(outlook.projectedFundMinor, { wholeNaira: true })}
        />
        <Figure label="Projected monthly income" value={formatNaira(outlook.projectedMonthlyIncomeMinor)} />
      </dl>
      {incomeChange < 0 && missed.length > 0 && (
        <p className="text-sm text-slate-600">
          Your projected income is {formatNaira(-incomeChange)} a month lower than when you bought the policy because{" "}
          {missed.length === 1 ? "one contribution was" : `${missed.length} contributions were`} missed.
        </p>
      )}

      <Card title="How your fund grows">
        {points.length > 1 ? (
          <GrowthChart points={points} today={today} />
        ) : (
          <p className="text-sm text-slate-600">Your growth chart appears after your first month.</p>
        )}
        <p className="mt-3 text-xs text-slate-500">
          Fund value counts each payment from the day it was received, with interest added monthly. The projection
          assumes every remaining contribution is paid. {ILLUSTRATION_NOTE}
        </p>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Contributions">
          <ul className="divide-y divide-slate-100 text-sm" aria-label="Recent and upcoming contributions">
            {ledger.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <p className="font-medium text-slate-900">
                    {formatNaira(c.amountMinor)}{" "}
                    <span className="font-normal text-slate-500">
                      · {c.type === "LUMP_SUM" ? "lump sum" : "monthly"} · due {formatDate(c.dueDate)}
                    </span>
                  </p>
                  {c.status === "FAILED" && c.nextAttemptAt && (
                    <p className="text-xs text-slate-500">
                      {c.failureReason}. Next try{" "}
                      {c.nextAttemptAt.toLocaleDateString("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" })}.
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${CONTRIBUTION_BADGE[c.status].className}`}
                  >
                    {CONTRIBUTION_BADGE[c.status].label}
                  </span>
                  {isOwner && c.status === "FAILED" && <PayNowButton contributionId={c.id} policyId={policy.id} />}
                </div>
              </li>
            ))}
          </ul>
          {isOwner && (
            <div className="mt-4 border-t border-slate-100 pt-4">
              <p className="mb-2 text-sm text-slate-700">
                Payment method: <strong>{paymentMethod}</strong>
              </p>
              <PaymentMethodForm policyId={policy.id} />
            </div>
          )}
        </Card>

        <div className="space-y-6">
          <Card title="Your income">
            <p className="mb-3 text-sm text-slate-600">
              Paid monthly for life from {formatDate(policy.payoutStartDate)}
              {policy.incomeEscalationBps ? `, rising ${policy.incomeEscalationBps / 100}% each year` : ""}. A proof of
              life check every six months keeps it flowing. First year, as projected today:
            </p>
            <table className="w-full text-sm">
              <caption className="sr-only">Projected income for the first twelve months</caption>
              <thead className="text-left text-xs text-slate-500">
                <tr>
                  <th className="py-1 font-medium">Payment date</th>
                  <th className="py-1 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody>
                {payoutPreview.map((p) => (
                  <tr key={p.date} className="border-t border-slate-100">
                    <td className="py-1">{formatDate(p.date)}</td>
                    <td className="py-1 text-right tabular-nums">{formatNaira(p.amountMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {isOwner && (
              <div className="mt-4 border-t border-slate-100 pt-4">
                <p className="mb-2 text-sm text-slate-700">
                  Will be paid into: <strong>{payoutAccount}</strong>
                </p>
                <PayoutAccountForm policyId={policy.id} />
              </div>
            )}
          </Card>

          <Card title="Beneficiaries">
            <dl className="text-sm">
              {policy.beneficiaries.map((b) => (
                <Row key={b.id} label={`${b.relationship} · ${b.shareBps / 100}%`} value={b.fullName} />
              ))}
            </dl>
          </Card>
        </div>
      </div>
    </div>
  );
}
