import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { Suspense } from "react";
import { SelectField } from "@/components/form-controls";
import { Button, Card, Field, PageHeading, Skeleton } from "@/components/ui";
import { formatNaira } from "@/domain/money";
import { AUDIT_ACTORS, AUDIT_AREAS, auditSearchSchema } from "@/lib/validation/operations";
import { requirePagePermission } from "@/server/auth/session";
import { services } from "@/server/container";
import { MoreLink } from "../more-link";

export const metadata: Metadata = { title: "Audit log" };

const options = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));

export default function AuditPage({ searchParams }: PageProps<"/ops/audit">) {
  return (
    <>
      <PageHeading
        title="Audit log"
        subtitle="Changes and staff actions, newest first. Entries cannot be edited or deleted."
      />
      <Suspense fallback={<Skeleton label="Loading the audit log…" />}>
        <AuditTrail searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function AuditTrail({ searchParams }: { searchParams: PageProps<"/ops/audit">["searchParams"] }) {
  const user = await requirePagePermission("audit:read", "/ops/audit");
  const search = auditSearchSchema.parse(await searchParams);
  const { items, nextId } = await services.operations.auditTrail(user, {
    policyNumber: search.policy,
    area: search.area,
    actor: search.actor,
    from: search.from,
    to: search.to,
    afterId: search.after,
  });

  return (
    <Card>
      {/* The key resets the inputs when the search changes through a link. */}
      <Form
        key={JSON.stringify(search)}
        action="/ops/audit"
        className="mb-6 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3"
        role="search"
      >
        <Field label="Policy number" name="policy" maxLength={100} defaultValue={search.policy} />
        <SelectField
          label="Area"
          name="area"
          options={options(AUDIT_AREAS)}
          placeholder="Everything"
          defaultValue={search.area ?? ""}
        />
        <SelectField
          label="Done by"
          name="actor"
          options={options(AUDIT_ACTORS)}
          placeholder="Anyone"
          defaultValue={search.actor ?? ""}
        />
        <Field label="From" name="from" type="date" defaultValue={search.from} />
        <Field label="To" name="to" type="date" defaultValue={search.to} />
        <Button type="submit">Filter</Button>
      </Form>

      {items.length === 0 ? (
        <p className="text-sm text-slate-600">No entries match.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm" aria-label="Audit entries">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2 pr-4 font-medium">When</th>
                <th className="py-2 pr-4 font-medium">Who</th>
                <th className="py-2 pr-4 font-medium">Action</th>
                <th className="py-2 font-medium">Details</th>
              </tr>
            </thead>
            <tbody>
              {items.map((entry) => (
                <tr key={entry.id} className="border-b border-slate-100 align-top">
                  <td className="py-2 pr-4 whitespace-nowrap tabular-nums">
                    {entry.createdAt.toLocaleString("en-NG", {
                      dateStyle: "short",
                      timeStyle: "medium",
                      timeZone: "Africa/Lagos",
                    })}
                  </td>
                  <td className="py-2 pr-4">{entry.actorEmail ?? "System"}</td>
                  <td className="py-2 pr-4">
                    <span className="font-mono text-xs">{entry.action}</span>
                    {entry.policyId && (
                      <Link href={`/policies/${entry.policyId}`} className="block text-xs text-teal-700 underline">
                        Open policy
                      </Link>
                    )}
                  </td>
                  <td className="min-w-64 py-2 text-xs break-words text-slate-600">{describe(entry.metadata)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <MoreLink path="/ops/audit" search={search} nextId={nextId}>
        Older entries
      </MoreLink>
    </Card>
  );
}

/** "amount: ₦500.00 · from: PAYOUT_ACTIVE": readable without hiding anything that was recorded. */
function describe(metadata: Record<string, unknown>): string {
  return Object.entries(metadata)
    .filter(([key]) => key !== "policyId") // linked instead
    .map(([key, value]) => {
      if (key.endsWith("Minor") && typeof value === "number") return `${key.slice(0, -5)}: ${formatNaira(value)}`;
      return `${key}: ${typeof value === "object" ? JSON.stringify(value) : String(value)}`;
    })
    .join(" · ");
}
