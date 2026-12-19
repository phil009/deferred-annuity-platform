import { Figure } from "@/components/quote-figures";
import { Alert, Card } from "@/components/ui";
import { todayInLagos } from "@/domain/calendar";
import { formatNaira } from "@/domain/money";
import type { PayoutStatus } from "@/server/repositories/payout-repository";
import type { ProofOfLifeRecord } from "@/server/repositories/proof-of-life-repository";
import type { IncomePosition, PolicyDetail } from "@/server/services/policy-service";
import { formatDate, Row } from "./format";
import { PayoutAccountForm, ProofOfLifeForm } from "./income-controls";

const PAYOUT_BADGE: Record<PayoutStatus, { label: string; className: string }> = {
  PENDING: { label: "Scheduled", className: "bg-sky-100 text-sky-800" },
  PROCESSING: { label: "Processing", className: "bg-slate-100 text-slate-700" },
  PAID: { label: "Paid", className: "bg-green-100 text-green-800" },
  FAILED: { label: "Failed, will retry", className: "bg-amber-100 text-amber-800" },
  CANCELLED: { label: "Cancelled", className: "bg-slate-100 text-slate-600" },
};

/** The customer's view once income has started: what arrives, what is next, and what they must do to keep it. */
export function IncomeDashboard({ detail, isOwner }: { detail: PolicyDetail; isOwner: boolean }) {
  const { policy, payoutAccount, proofOfLife } = detail;
  const income: IncomePosition = detail.income!;
  const check = proofOfLife[0];
  const suspended = policy.status === "PAYOUT_SUSPENDED";
  const failed = income.payouts.find((p) => p.status === "FAILED");

  return (
    <div className="space-y-6">
      {policy.status === "PAYOUT_ACTIVE" && (
        <Alert tone="success">
          Your income is active: {formatNaira(income.next.amountMinor)} arrives on {formatDate(income.next.periodStart)}
          .
        </Alert>
      )}
      {suspended && (
        <Alert tone="error">
          Your income is paused because we did not receive your proof of life. {formatNaira(income.owedMinor)} is being
          held for you and will be paid once your proof of life is approved.
        </Alert>
      )}
      {!suspended && failed && (
        <Alert tone="error">
          We could not pay your income for {formatDate(failed.periodStart)} ({failed.failureReason}). We try again every
          day; please check your bank account below.
        </Alert>
      )}

      <dl className="grid gap-3 sm:grid-cols-3">
        <Figure label="Monthly income" value={formatNaira(income.next.amountMinor)} emphasis />
        <Figure label="Received so far" value={formatNaira(income.receivedMinor)} />
        <Figure
          label={suspended ? "Held for you" : "Owed to you"}
          value={income.owedMinor > 0 ? formatNaira(income.owedMinor) : "Nothing outstanding"}
        />
      </dl>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Payments">
          {income.payouts.length === 0 ? (
            <p className="text-sm text-slate-600">Your first payment will appear here.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm" aria-label="Income payments">
              {income.payouts.slice(0, 12).map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                  <p className="font-medium text-slate-900">
                    {formatNaira(p.amountMinor)}{" "}
                    <span className="font-normal text-slate-500">· {formatDate(p.periodStart)}</span>
                  </p>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${PAYOUT_BADGE[p.status].className}`}>
                    {PAYOUT_BADGE[p.status].label}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {isOwner && (
            <div className="mt-4 border-t border-slate-100 pt-4">
              <p className="mb-2 text-sm text-slate-700">
                Paid into: <strong>{payoutAccount}</strong>
              </p>
              <PayoutAccountForm policyId={policy.id} />
            </div>
          )}
        </Card>

        <div className="space-y-6">
          <Card title="Proof of life">
            <ProofOfLifeStatusText check={check} suspended={suspended} />
            {isOwner && check && ["DUE", "REJECTED", "MISSED"].includes(check.status) && (
              <ProofOfLifeForm policyId={policy.id} checkId={check.id} />
            )}
          </Card>

          <Card title="Your income">
            <dl className="text-sm">
              <Row label="Started" value={formatDate(income.schedule.firstPaymentDate)} />
              <Row label="Fund that bought it" value={formatNaira(income.schedule.fundAtPayoutStartMinor)} />
              <Row
                label="Yearly increase"
                value={
                  income.schedule.incomeEscalationBps ? `${income.schedule.incomeEscalationBps / 100}%` : "Level income"
                }
              />
            </dl>
            <p className="mt-3 text-xs text-slate-500">
              Paid monthly for as long as you live. Your income is fixed and no longer depends on the fund.
            </p>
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

function ProofOfLifeStatusText({ check, suspended }: { check: ProofOfLifeRecord | undefined; suspended: boolean }) {
  const text = (() => {
    switch (check?.status) {
      case "DUE":
        return `Please send a selfie or an ID document by ${formatDate(check.dueDate)}. If we have nothing by ${formatDate(check.graceEndsOn)}, your income will be paused.`;
      case "REJECTED":
        return `We could not accept what you sent: ${check.reviewNote}. Please send something new${suspended ? "" : ` by ${formatDate(check.graceEndsOn)}`}.`;
      case "MISSED":
        return "Send your proof of life now to restart your income. You will be paid for every month you missed.";
      case "SUBMITTED":
        return `Thank you. We received your proof of life on ${formatDate(todayInLagos(check.submittedAt!))} and are reviewing it.`;
      case "APPROVED":
        return `Your last proof of life was approved on ${formatDate(todayInLagos(check.reviewedAt!))}. We will let you know when the next one is due.`;
      default:
        return "Nothing needed now. We ask for a proof of life every six months, and will let you know 30 days ahead.";
    }
  })();
  return <p className="mb-4 text-sm text-slate-600">{text}</p>;
}
