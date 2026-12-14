import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { StatusBadge } from "@/components/quote-figures";
import { Card, PageHeading, Skeleton } from "@/components/ui";
import { formatNaira } from "@/domain/money";
import { requirePagePermission } from "@/server/auth/session";
import { services } from "@/server/container";

export const metadata: Metadata = { title: "My policies" };

export default function DashboardPage() {
  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <PageHeading title="My policies" />
        <Link
          href="/quote"
          className="rounded-md bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800"
        >
          Get a quote
        </Link>
      </div>
      <Suspense fallback={<Skeleton label="Loading your policies…" />}>
        <DashboardContent />
      </Suspense>
    </>
  );
}

async function DashboardContent() {
  const user = await requirePagePermission("policy:read:own", "/dashboard");
  const policies = await services.policies.listMine(user);

  if (policies.length === 0) {
    return (
      <Card>
        <p className="text-sm text-slate-600">
          You have no policies yet.{" "}
          <Link href="/quote" className="text-teal-700 underline">
            Get a quote
          </Link>{" "}
          to see what your savings could become.
        </p>
      </Card>
    );
  }

  return (
    <ul className="space-y-3">
      {policies.map((p) => (
        <li key={p.id}>
          <Link
            href={`/policies/${p.id}`}
            className="block rounded-lg border border-slate-200 bg-white p-4 shadow-sm hover:border-teal-600"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-900">{p.policyNumber}</span>
              <StatusBadge status={p.status} />
            </div>
            <p className="mt-1 text-sm text-slate-600">
              {p.quote ? `Projected income ${formatNaira(p.quote.projectedMonthlyIncomeMinor)} a month` : ""} · income
              starts {p.payoutStartDate}
            </p>
          </Link>
        </li>
      ))}
    </ul>
  );
}
