import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Card, PageHeading, Skeleton } from "@/components/ui";
import { SignUpForm } from "./signup-form";

export const metadata: Metadata = { title: "Create an account" };

export default function SignUpPage({ searchParams }: PageProps<"/signup">) {
  return (
    <div className="mx-auto max-w-md">
      <PageHeading
        title="Create your account"
        subtitle="You will add your personal details (KYC) when you buy a policy."
      />
      <Card>
        <Suspense fallback={<Skeleton />}>
          <SignUpWithNext searchParams={searchParams} />
        </Suspense>
      </Card>
    </div>
  );
}

async function SignUpWithNext({ searchParams }: { searchParams: PageProps<"/signup">["searchParams"] }) {
  const { next } = await searchParams;
  // `next` is validated again on the server (safeRedirectPath) before any redirect.
  const safeNext = typeof next === "string" ? next : undefined;
  return (
    <>
      <SignUpForm next={safeNext} />
      <p className="mt-4 text-sm text-slate-600">
        Already have an account?{" "}
        <Link
          href={safeNext ? `/login?next=${encodeURIComponent(safeNext)}` : "/login"}
          className="text-teal-700 underline"
        >
          Sign in
        </Link>
      </p>
    </>
  );
}
