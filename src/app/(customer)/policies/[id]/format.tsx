export function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 border-b border-slate-100 py-1.5 sm:block">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right font-medium text-slate-900 sm:text-left">{value}</dd>
    </div>
  );
}

/** ISO calendar date → "5 January 2027". Calendar dates have no time zone, so format in UTC. */
export function formatDate(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-NG", { dateStyle: "long", timeZone: "UTC" });
}
