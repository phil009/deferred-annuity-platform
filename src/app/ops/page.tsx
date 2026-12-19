import type { Metadata } from "next";
import { Suspense } from "react";
import { Card, PageHeading, Skeleton } from "@/components/ui";
import { requirePagePermission } from "@/server/auth/session";
import { services } from "@/server/container";
import { ReviewForm } from "./review-form";

export const metadata: Metadata = { title: "Operations" };

export default function OpsPage() {
  return (
    <>
      <PageHeading title="Operations" subtitle="Review proof-of-life evidence." />
      <Suspense fallback={<Skeleton label="Loading the review queue…" />}>
        <ReviewQueue />
      </Suspense>
    </>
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
                  {customerName} · {policyNumber}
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
