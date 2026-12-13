import type { Metadata } from "next";
import Link from "next/link";
import { Card, PageHeading } from "@/components/ui";

export const metadata: Metadata = { title: "No access" };

export default function ForbiddenPage() {
  return (
    <div className="mx-auto max-w-md">
      <PageHeading title="You don't have access to this page" />
      <Card>
        <p className="text-sm text-slate-600">
          Your account doesn&apos;t have permission to view this page. If you think it should, contact an administrator.
        </p>
        <Link href="/" className="mt-4 inline-block text-sm text-teal-700 underline">
          Go to the home page
        </Link>
      </Card>
    </div>
  );
}
