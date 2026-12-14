import Link from "next/link";
import { Card } from "@/components/ui";

export default function HomePage() {
  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <h1 className="text-3xl font-semibold text-slate-900">An income for life, planned today.</h1>
        <p className="max-w-2xl text-slate-600">
          A LifeCore deferred annuity grows your savings at a guaranteed rate. From the date you choose, it pays you a
          monthly income for as long as you live.
        </p>
        <div className="flex gap-3">
          <Link
            href="/quote"
            className="rounded-md bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800"
          >
            Get a quote
          </Link>
          <Link
            href="/signup"
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            Create an account
          </Link>
          <Link
            href="/login"
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            Sign in
          </Link>
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="1. Accumulation">
          <p className="text-sm text-slate-600">
            Pay in a lump sum, monthly contributions, or both. Your fund grows at a rate that is guaranteed from the day
            you buy.
          </p>
        </Card>
        <Card title="2. Payout">
          <p className="text-sm text-slate-600">
            From your chosen start date you receive a monthly income for life. A quick proof-of-life check every six
            months keeps payments flowing.
          </p>
        </Card>
      </div>
    </div>
  );
}
