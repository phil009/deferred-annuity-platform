import type { Metadata } from "next";
import { Suspense } from "react";
import { Card, PageHeading, Skeleton } from "@/components/ui";
import { requirePagePermission } from "@/server/auth/session";

export const metadata: Metadata = { title: "My policies" };

export default function DashboardPage() {
  return (
    <>
      <PageHeading title="My policies" />
      <Suspense fallback={<Skeleton label="Loading your policies…" />}>
        <DashboardContent />
      </Suspense>
    </>
  );
}

async function DashboardContent() {
  const user = await requirePagePermission("policy:read:own", "/dashboard");
  return (
    <Card>
      <p className="text-sm text-slate-600">
        Signed in as <strong>{user.email}</strong>. You have no policies yet. (Quotes, purchase and your policy
        dashboard arrive in phases 2 and 3.)
      </p>
    </Card>
  );
}
