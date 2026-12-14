import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Card, PageHeading, Skeleton } from "@/components/ui";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <div className="mx-auto max-w-md">
      <PageHeading title="Sign in" />
      <Card>
        <Suspense fallback={<Skeleton />}>
          <LoginFormWithNext searchParams={searchParams} />
        </Suspense>
      </Card>
    </div>
  );
}

async function LoginFormWithNext({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const { next } = await searchParams;
  // `next` is validated again on the server (safeRedirectPath) before any redirect.
  const safeNext = typeof next === "string" ? next : undefined;
  return (
    <>
      <LoginForm next={safeNext} />
      <p className="mt-4 text-sm text-slate-600">
        New to LifeCore?{" "}
        <Link
          href={safeNext ? `/signup?next=${encodeURIComponent(safeNext)}` : "/signup"}
          className="text-teal-700 underline"
        >
          Create an account
        </Link>
      </p>
    </>
  );
}
