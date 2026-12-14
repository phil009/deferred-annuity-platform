import Link from "next/link";
import { Suspense } from "react";
import { can } from "@/domain/auth/permissions";
import { getCurrentUser } from "@/server/auth/session";
import { signOutAction } from "@/server/actions/auth-actions";

export function SiteHeader() {
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4">
        <Link href="/" className="font-semibold text-teal-800">
          LifeCore Annuities
        </Link>
        <Suspense fallback={<span className="text-sm text-slate-400">…</span>}>
          <UserNav />
        </Suspense>
      </div>
    </header>
  );
}

/** Navigation reflects the role, but hiding a link is not access control: every page checks again. */
async function UserNav() {
  const user = await getCurrentUser();
  if (!user) {
    return (
      <nav className="flex gap-4 text-sm">
        <Link href="/quote" className="text-slate-700 hover:text-teal-800">
          Get a quote
        </Link>
        <Link href="/login" className="text-slate-700 hover:text-teal-800">
          Sign in
        </Link>
        <Link href="/signup" className="text-slate-700 hover:text-teal-800">
          Create account
        </Link>
      </nav>
    );
  }
  return (
    <nav className="flex items-center gap-4 text-sm">
      {can(user.role, "policy:read:own") && (
        <Link href="/dashboard" className="text-slate-700 hover:text-teal-800">
          My policies
        </Link>
      )}
      {can(user.role, "policy:read:any") && (
        <Link href="/ops" className="text-slate-700 hover:text-teal-800">
          Operations
        </Link>
      )}
      {can(user.role, "user:manage") && (
        <Link href="/admin" className="text-slate-700 hover:text-teal-800">
          Admin
        </Link>
      )}
      <span className="hidden text-slate-500 sm:inline">{user.email}</span>
      <form action={signOutAction}>
        <button type="submit" className="text-slate-700 hover:text-teal-800">
          Sign out
        </button>
      </form>
    </nav>
  );
}
