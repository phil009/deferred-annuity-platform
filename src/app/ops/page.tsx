import type { Metadata } from "next";
import { Suspense } from "react";
import { Card, PageHeading, Skeleton } from "@/components/ui";
import { requirePagePermission } from "@/server/auth/session";

export const metadata: Metadata = { title: "Operations" };

export default function OpsPage() {
  return (
    <>
      <PageHeading title="Operations" subtitle="Policy search, proof-of-life review and the audit log." />
      <Suspense fallback={<Skeleton />}>
        <OpsContent />
      </Suspense>
    </>
  );
}

async function OpsContent() {
  const user = await requirePagePermission("policy:read:any", "/ops");
  return (
    <Card>
      <p className="text-sm text-slate-600">
        Signed in as <strong>{user.email}</strong> ({user.role.replace("_", " ").toLowerCase()}). The operations
        dashboard is built in phase 5.
      </p>
    </Card>
  );
}
