import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ILLUSTRATION_NOTE, QuoteFigures, StatusBadge } from "@/components/quote-figures";
import { Alert, Card, PageHeading, Skeleton } from "@/components/ui";
import { can } from "@/domain/auth/permissions";
import { formatNaira } from "@/domain/money";
import { getCurrentUser } from "@/server/auth/session";
import { services } from "@/server/container";
import { isAppError } from "@/server/errors";
import type { PolicyDetail } from "@/server/services/policy-service";
import { EndedPolicy } from "./ended-policy";
import { formatDate, Row } from "./format";
import { IncomeDashboard } from "./income-dashboard";
import { PolicyDashboard } from "./policy-dashboard";
import { AcceptQuoteForm, MockCheckout } from "./policy-actions";
import { StaffPanel } from "./staff-panel";

export const metadata: Metadata = { title: "Policy" };

export default function PolicyPage({ params }: PageProps<"/policies/[id]">) {
  return (
    <Suspense fallback={<Skeleton label="Loading your policy…" />}>
      <PolicyContent params={params} />
    </Suspense>
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function PolicyContent({ params }: { params: PageProps<"/policies/[id]">["params"] }) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/policies/${id}`)}`);
  if (!UUID.test(id)) notFound();

  let detail: PolicyDetail;
  try {
    // The service decides who may see this policy: its owner, or staff.
    detail = await services.policies.getDetail(user, id);
  } catch (e) {
    if (isAppError(e) && e.code === "NOT_FOUND") notFound();
    throw e;
  }
  const { policy, contributions } = detail;
  const isOwner = user.customerId !== null && user.customerId === policy.customerId;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <PageHeading title={`Policy ${policy.policyNumber}`} />
        <div className="mb-6">
          <StatusBadge status={policy.status} />
        </div>
      </div>

      {policy.status === "TERMINATED" ? (
        <EndedPolicy detail={detail} />
      ) : detail.income ? (
        <IncomeDashboard detail={detail} isOwner={isOwner} />
      ) : detail.outlook ? (
        <PolicyDashboard detail={detail} isOwner={isOwner} />
      ) : (
        <BeforeActivation detail={detail} isOwner={isOwner} contributions={contributions} />
      )}

      {!isOwner && can(user.role, "policy:read:any") && (
        <Suspense fallback={<Skeleton label="Loading the staff view…" />}>
          <StaffPanel user={user} policy={policy} today={detail.today} />
        </Suspense>
      )}
    </div>
  );
}

function BeforeActivation({
  detail,
  isOwner,
  contributions,
}: {
  detail: PolicyDetail;
  isOwner: boolean;
  contributions: PolicyDetail["contributions"];
}) {
  const { policy } = detail;
  const due = contributions.filter((c) => c.status === "SCHEDULED" || c.status === "FAILED");
  const dueMinor = due.reduce((sum, c) => sum + c.amountMinor, 0);
  const lastFailure = contributions.find((c) => c.status === "FAILED")?.failureReason;
  const inFlight = contributions.some((c) => c.status === "PROCESSING");

  return (
    <>
      <Card title={policy.status === "QUOTED" ? "Your confirmed price" : "Your plan"}>
        <div className="space-y-4">
          {policy.quote && (
            <QuoteFigures
              projectedFundMinor={policy.quote.projectedFundMinor}
              projectedMonthlyIncomeMinor={policy.quote.projectedMonthlyIncomeMinor}
              guaranteedRateBps={policy.guaranteedRateBps}
              incomeEscalationBps={policy.incomeEscalationBps}
            />
          )}
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <Row label="Lump sum" value={policy.lumpSumMinor ? formatNaira(policy.lumpSumMinor) : "None"} />
            <Row
              label="Monthly contribution"
              value={
                policy.monthlyContributionMinor
                  ? `${formatNaira(policy.monthlyContributionMinor)} on day ${policy.contributionDay} of each month`
                  : "None"
              }
            />
            <Row label="Income starts" value={formatDate(policy.payoutStartDate)} />
            <Row
              label="Beneficiaries"
              value={policy.beneficiaries
                .map((b) => `${b.fullName} (${b.relationship}, ${b.shareBps / 100}%)`)
                .join("; ")}
            />
          </dl>
          <p className="text-xs text-slate-500">{ILLUSTRATION_NOTE}</p>
        </div>
      </Card>

      {isOwner && policy.status === "QUOTED" && policy.quote && (
        <Card title="Accept your quote">
          <p className="mb-4 text-sm text-slate-600">
            This price is held until{" "}
            {policy.quote.expiresAt.toLocaleDateString("en-NG", { dateStyle: "long", timeZone: "Africa/Lagos" })}.
            Accepting it takes you to payment.
          </p>
          <AcceptQuoteForm policyId={policy.id} />
        </Card>
      )}

      {isOwner && policy.status === "PENDING_PAYMENT" && (
        <Card title="First payment">
          <div className="space-y-4">
            {inFlight ? (
              <Alert tone="info">
                We are confirming your payment with the provider. Please do not pay again: this page will update once it
                is confirmed.
              </Alert>
            ) : (
              <>
                {lastFailure && (
                  <Alert tone="error">Your last payment attempt failed: {lastFailure}. You can try again.</Alert>
                )}
                <p className="text-sm text-slate-700">
                  Amount due today: <strong>{formatNaira(dueMinor)}</strong>
                  {due.length > 1 ? " (your lump sum and first monthly contribution)" : ""}.
                </p>
                <MockCheckout policyId={policy.id} amountLabel={formatNaira(dueMinor)} />
              </>
            )}
          </div>
        </Card>
      )}
    </>
  );
}
