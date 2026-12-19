import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { StatusBadge } from "@/components/quote-figures";
import { Card, PageHeading, Skeleton } from "@/components/ui";
import { formatNaira } from "@/domain/money";
import { requirePagePermission } from "@/server/auth/session";
import { markNotificationsReadAction } from "@/server/actions/contribution-actions";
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
    <div className="grid gap-6 lg:grid-cols-3">
      <ul className="space-y-3 lg:col-span-2" aria-label="Your policies">
        {policies.map(({ policy: p, outlook, income }) => (
          <li key={p.id}>
            <Link
              href={`/policies/${p.id}`}
              className="block rounded-lg border border-slate-200 bg-white p-4 shadow-sm hover:border-teal-600"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">{p.policyNumber}</span>
                <StatusBadge status={p.status} />
              </div>
              {p.status === "TERMINATED" ? (
                <p className="mt-1 text-sm text-slate-600">This policy has ended.</p>
              ) : income ? (
                <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
                  <Stat label="Monthly income" value={formatNaira(income.next.amountMinor, { wholeNaira: true })} />
                  <Stat label="Received" value={formatNaira(income.receivedMinor, { wholeNaira: true })} />
                  <Stat
                    label={p.status === "PAYOUT_SUSPENDED" ? "Held" : "Next payment"}
                    value={
                      p.status === "PAYOUT_SUSPENDED"
                        ? formatNaira(income.owedMinor, { wholeNaira: true })
                        : income.next.periodStart
                    }
                  />
                </dl>
              ) : outlook ? (
                <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
                  <Stat label="Paid in" value={formatNaira(outlook.paidInMinor, { wholeNaira: true })} />
                  <Stat label="Fund value" value={formatNaira(outlook.fundValueMinor, { wholeNaira: true })} />
                  <Stat
                    label="Projected income"
                    value={`${formatNaira(outlook.projectedMonthlyIncomeMinor, { wholeNaira: true })}/mo`}
                  />
                </dl>
              ) : (
                <p className="mt-1 text-sm text-slate-600">
                  {p.status === "QUOTED" ? "Review and accept your quote" : "Awaiting your first payment"} · income
                  starts {p.payoutStartDate}
                </p>
              )}
            </Link>
          </li>
        ))}
      </ul>
      <Suspense fallback={<Skeleton label="Loading notifications…" />}>
        <Notifications />
      </Suspense>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="font-semibold text-slate-900 tabular-nums">{value}</dd>
    </div>
  );
}

async function Notifications() {
  const user = await requirePagePermission("policy:read:own", "/dashboard");
  const { items, unread } = await services.notifications.recent(user, 6);
  return (
    <Card title={unread ? `Notifications (${unread} new)` : "Notifications"}>
      {items.length === 0 ? (
        <p className="text-sm text-slate-600">Nothing yet.</p>
      ) : (
        <>
          <ul className="space-y-3 text-sm">
            {items.map((n) => (
              <li key={n.id} className={n.readAt ? "text-slate-500" : ""}>
                <p className="font-medium text-slate-900">
                  {!n.readAt && (
                    <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-teal-600" aria-label="New" />
                  )}
                  {n.title}
                </p>
                <p>{n.body}</p>
                <p className="text-xs text-slate-400">
                  {n.createdAt.toLocaleString("en-NG", {
                    dateStyle: "medium",
                    timeStyle: "short",
                    timeZone: "Africa/Lagos",
                  })}
                </p>
              </li>
            ))}
          </ul>
          {unread > 0 && (
            <form action={markNotificationsReadAction} className="mt-4">
              <button type="submit" className="text-sm text-teal-700 underline">
                Mark all as read
              </button>
            </form>
          )}
        </>
      )}
    </Card>
  );
}
