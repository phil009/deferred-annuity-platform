import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Card, PageHeading, Skeleton } from "@/components/ui";
import { POLICY_STATUSES, STATUS_LABELS } from "@/domain/policy/status";
import { requirePagePermission } from "@/server/auth/session";
import { services } from "@/server/container";
import { ReviewForm } from "./review-form";

export const metadata: Metadata = { title: "Operations" };

export default function OpsPage() {
  return (
    <>
      <PageHeading title="Operations" subtitle="What needs attention, and where policies stand." />
      <div className="space-y-6">
        <Suspense fallback={<Skeleton label="Loading the overview…" />}>
          <OverviewPanel />
        </Suspense>
        <Suspense fallback={<Skeleton label="Loading the review queue…" />}>
          <ReviewQueue />
        </Suspense>
      </div>
    </>
  );
}

async function OverviewPanel() {
  const user = await requirePagePermission("policy:read:any", "/ops");
  const { policies, reviewsWaiting, failedPayouts, deadJobs } = await services.operations.overview(user);
  return (
    <>
      <dl className="grid gap-3 sm:grid-cols-3">
        <Attention label="Proofs of life to review" count={reviewsWaiting} hint="Longest waiting first, below" />
        <Attention label="Payouts that failed" count={failedPayouts} hint="Tried again every day" />
        <Attention label="Jobs that gave up" count={deadJobs} hint="An administrator needs to look" />
      </dl>
      <Card title="Policies by status">
        <ul className="grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
          {POLICY_STATUSES.map((status) => (
            <li key={status}>
              <Link
                href={`/ops/policies?status=${status}`}
                className="flex justify-between gap-2 border-b border-slate-100 py-2 text-sm text-slate-600 hover:text-teal-800"
              >
                {STATUS_LABELS[status]}
                <span className="font-semibold text-slate-900 tabular-nums">{policies[status]}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

function Attention({ label, count, hint }: { label: string; count: number; hint: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <dt className="text-sm text-slate-600">{label}</dt>
      <dd>
        <span className="block text-2xl font-semibold text-slate-900 tabular-nums">{count}</span>
        <span className="text-xs text-slate-500">{count === 0 ? "None" : hint}</span>
      </dd>
    </div>
  );
}

async function ReviewQueue() {
  const user = await requirePagePermission("proof-of-life:review", "/ops");
  const items = await services.proofOfLife.reviewQueue(user);

  return (
    <Card title={`Proof of life to review (${items.length})`}>
      {items.length === 0 ? (
        <p className="text-sm text-slate-600">Nothing is waiting for review.</p>
      ) : (
        <ul className="divide-y divide-slate-200" aria-label="Evidence to review">
          {items.map(({ check, policyNumber, policySuspended, customerName, dateOfBirth, document }) => (
            <li key={check.id} className="grid gap-4 py-4 md:grid-cols-2">
              <div className="space-y-1 text-sm">
                <p className="font-medium text-slate-900">
                  {customerName} ·{" "}
                  <Link href={`/policies/${check.policyId}`} className="text-teal-700 underline">
                    {policyNumber}
                  </Link>
                </p>
                <p className="text-slate-600">
                  Born {dateOfBirth} · check due {check.dueDate} · sent{" "}
                  {check.submittedAt?.toLocaleString("en-NG", {
                    dateStyle: "medium",
                    timeStyle: "short",
                    timeZone: "Africa/Lagos",
                  })}
                </p>
                {policySuspended && (
                  <p className="font-medium text-red-700">
                    Income is paused: approving restarts it and pays the arrears.
                  </p>
                )}
                {document && (
                  <a
                    href={`/api/documents/${document.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block text-teal-700 underline"
                  >
                    Open {document.type === "SELFIE" ? "selfie" : "ID document"}
                  </a>
                )}
              </div>
              <ReviewForm checkId={check.id} policyNumber={policyNumber} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
