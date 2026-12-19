import { Figure } from "@/components/quote-figures";
import { Alert, Card } from "@/components/ui";
import { todayInLagos } from "@/domain/calendar";
import { formatNaira } from "@/domain/money";
import type { PolicyDetail } from "@/server/services/policy-service";
import { formatDate, Row } from "./format";

/** What is left to show once a policy has ended. No forms: nothing about it can change any more. */
export function EndedPolicy({ detail }: { detail: PolicyDetail }) {
  const { policy, contributions, income } = detail;
  const paidInMinor = contributions.filter((c) => c.status === "PAID").reduce((sum, c) => sum + c.amountMinor, 0);

  return (
    <div className="space-y-6">
      <Alert tone="info">
        This policy ended on {formatDate(todayInLagos(policy.terminatedAt!))}. No new payments will be taken or made.
        {policy.terminationReason === "DEATH" &&
          policy.activatedAt &&
          " A claim for the beneficiaries has been raised with our claims team."}
      </Alert>
      <dl className="grid gap-3 sm:grid-cols-2">
        <Figure label="Paid in" value={formatNaira(paidInMinor)} />
        <Figure label="Income paid out" value={formatNaira(income?.receivedMinor ?? 0)} />
      </dl>
      <Card title="Beneficiaries">
        <dl className="text-sm">
          {policy.beneficiaries.map((b) => (
            <Row key={b.id} label={`${b.relationship} · ${b.shareBps / 100}%`} value={b.fullName} />
          ))}
        </dl>
      </Card>
    </div>
  );
}
