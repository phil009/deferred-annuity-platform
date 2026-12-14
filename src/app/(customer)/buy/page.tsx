import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeading, Skeleton } from "@/components/ui";
import { requirePagePermission } from "@/server/auth/session";
import { features, services } from "@/server/container";
import { ApplicationForm, type PlanDefaults } from "./application-form";

export const metadata: Metadata = { title: "Apply" };

export default function BuyPage({ searchParams }: PageProps<"/buy">) {
  return (
    <>
      <PageHeading
        title="Apply for a deferred annuity"
        subtitle="We will confirm your price using your verified date of birth before you pay anything."
      />
      <Suspense fallback={<Skeleton label="Loading your application…" />}>
        <Application searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v.slice(0, 32) : "");

async function Application({ searchParams }: { searchParams: PageProps<"/buy">["searchParams"] }) {
  const params = await searchParams;
  const user = await requirePagePermission(
    "policy:buy",
    `/buy?${new URLSearchParams(Object.entries(params).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])))}`,
  );
  const profile = await services.policies.myProfile(user);

  // Prefill from the public quote. These are only defaults: everything is validated and re-priced on submit.
  const defaults: PlanDefaults = {
    lumpSum: one(params.lumpSum),
    monthlyContribution: one(params.monthlyContribution),
    payoutStartMonth: /^\d{4}-\d{2}$/.test(one(params.payoutStartMonth)) ? one(params.payoutStartMonth) : "",
    incomeEscalationBps: one(params.incomeEscalationBps) || "0",
  };

  return (
    <ApplicationForm
      defaults={defaults}
      needsKyc={profile === null}
      profileName={profile?.fullName ?? null}
      escalationEnabled={features().incomeEscalation}
    />
  );
}
