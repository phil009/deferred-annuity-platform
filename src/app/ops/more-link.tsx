import Link from "next/link";

/** The same search, continued from the last row shown. */
export function MoreLink({
  path,
  search,
  nextId,
  children,
}: {
  path: "/ops/policies" | "/ops/audit";
  search: Record<string, string | undefined>;
  nextId: string | null;
  children: string;
}) {
  const href = (after?: string) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...search, after })) if (value) params.set(key, value);
    return `${path}?${params}`;
  };
  return (
    <div className="mt-4 flex gap-6 text-sm text-teal-700">
      {search.after && (
        <Link href={href()} className="underline">
          Back to the newest
        </Link>
      )}
      {nextId && (
        <Link href={href(nextId)} className="underline">
          {children}
        </Link>
      )}
    </div>
  );
}
