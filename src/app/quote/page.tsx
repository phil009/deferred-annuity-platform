import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { PageHeading, Skeleton } from "@/components/ui";
import { features } from "@/server/container";
import { QuoteCalculator } from "./quote-calculator";

export const metadata: Metadata = { title: "Get a quote" };

export default function QuotePage() {
  return (
    <>
      <PageHeading
        title="Get a quote"
        subtitle="See what your savings could grow to and the monthly income they could buy. No sign-up needed."
      />
      <Suspense fallback={<Skeleton label="Loading the calculator…" />}>
        <Calculator />
      </Suspense>
    </>
  );
}

async function Calculator() {
  // Feature flags are read per request, so switching one needs no rebuild.
  await connection();
  return <QuoteCalculator escalationEnabled={features().incomeEscalation} />;
}
