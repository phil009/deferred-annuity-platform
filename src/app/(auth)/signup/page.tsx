import type { Metadata } from "next";
import Link from "next/link";
import { Card, PageHeading } from "@/components/ui";
import { SignUpForm } from "./signup-form";

export const metadata: Metadata = { title: "Create an account" };

export default function SignUpPage() {
  return (
    <div className="mx-auto max-w-md">
      <PageHeading
        title="Create your account"
        subtitle="You will add your personal details (KYC) when you buy a policy."
      />
      <Card>
        <SignUpForm />
        <p className="mt-4 text-sm text-slate-600">
          Already have an account?{" "}
          <Link href="/login" className="text-teal-700 underline">
            Sign in
          </Link>
        </p>
      </Card>
    </div>
  );
}
