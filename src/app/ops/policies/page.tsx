import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { Suspense } from "react";
import { SelectField } from "@/components/form-controls";
import { StatusBadge } from "@/components/quote-figures";
import { Button, Card, Field, PageHeading, Skeleton } from "@/components/ui";
import { POLICY_STATUSES, STATUS_LABELS } from "@/domain/policy/status";
import { policySearchSchema } from "@/lib/validation/operations";
import { requirePagePermission } from "@/server/auth/session";
import { services } from "@/server/container";
import { MoreLink } from "../more-link";

export const metadata: Metadata = { title: "Policies" };

const STATUS_OPTIONS = POLICY_STATUSES.map((value) => ({ value, label: STATUS_LABELS[value] }));

export default function OpsPoliciesPage({ searchParams }: PageProps<"/ops/policies">) {
  return (
    <>
      <PageHeading title="Policies" />
      <Suspense fallback={<Skeleton label="Loading policies…" />}>
        <PolicySearch searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function PolicySearch({ searchParams }: { searchParams: PageProps<"/ops/policies">["searchParams"] }) {
  const user = await requirePagePermission("policy:read:any", "/ops/policies");
  const search = policySearchSchema.parse(await searchParams);
  const { items, nextId } = await services.operations.searchPolicies(user, {
    text: search.q,
    status: search.status,
    afterId: search.after,
  });

  return (
    <Card>
      {/* The key resets the inputs when the search changes through a link. */}
      <Form
        key={JSON.stringify(search)}
        action="/ops/policies"
        className="mb-6 grid items-end gap-4 sm:grid-cols-[2fr_1fr_auto]"
        role="search"
      >
        <Field label="Policy number, name or email" name="q" maxLength={100} defaultValue={search.q} />
        <SelectField
          label="Status"
          name="status"
          options={STATUS_OPTIONS}
          placeholder="Any status"
          defaultValue={search.status ?? ""}
        />
        <Button type="submit">Search</Button>
      </Form>

      {items.length === 0 ? (
        <p className="text-sm text-slate-600">No policies match.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm" aria-label="Policies">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2 pr-4 font-medium">Policy</th>
                <th className="py-2 pr-4 font-medium">Customer</th>
                <th className="py-2 pr-4 font-medium">Status</th>
                <th className="py-2 font-medium">Income starts</th>
              </tr>
            </thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id} className="border-b border-slate-100">
                  <td className="py-2 pr-4 whitespace-nowrap">
                    <Link href={`/policies/${p.id}`} className="font-medium text-teal-700 underline">
                      {p.policyNumber}
                    </Link>
                  </td>
                  <td className="py-2 pr-4">
                    {p.customerName}
                    <span className="block text-xs text-slate-500">{p.customerEmail}</span>
                  </td>
                  <td className="py-2 pr-4 whitespace-nowrap">
                    <StatusBadge status={p.status} />
                  </td>
                  <td className="py-2 whitespace-nowrap tabular-nums">{p.payoutStartDate}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <MoreLink path="/ops/policies" search={search} nextId={nextId}>
        More policies
      </MoreLink>
    </Card>
  );
}
