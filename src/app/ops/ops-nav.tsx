"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/ops", label: "Overview" },
  { href: "/ops/policies", label: "Policies" },
  { href: "/ops/audit", label: "Audit log" },
] as const;

export function OpsNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Operations" className="mb-6 flex gap-6 border-b border-slate-200 text-sm">
      {TABS.map(({ href, label }) => (
        <Link
          key={href}
          href={href}
          aria-current={pathname === href ? "page" : undefined}
          className="-mb-px border-b-2 border-transparent pb-2 text-slate-600 hover:text-teal-800 aria-[current=page]:border-teal-700 aria-[current=page]:font-medium aria-[current=page]:text-slate-900"
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
