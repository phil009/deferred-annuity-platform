import type { Metadata } from "next";
import { Suspense } from "react";
import { Card, PageHeading, Skeleton } from "@/components/ui";
import { requirePagePermission } from "@/server/auth/session";
import { services } from "@/server/container";
import { RoleForm } from "./role-form";
import { RunJobsForm } from "./run-jobs-form";

export const metadata: Metadata = { title: "Admin" };

export default function AdminPage() {
  return (
    <>
      <PageHeading title="Admin" subtitle="Manage who can access the operations dashboard, and the scheduled jobs." />
      <div className="space-y-6">
        <Suspense fallback={<Skeleton label="Loading users…" />}>
          <UsersTable />
        </Suspense>
        <Suspense fallback={<Skeleton label="Loading jobs…" />}>
          <JobsPanel />
        </Suspense>
      </div>
    </>
  );
}

async function UsersTable() {
  const admin = await requirePagePermission("user:manage", "/admin");
  const users = await services.userAdmin.listUsers(admin);

  return (
    <Card title="Users">
      <div className="overflow-x-auto">
        <table className="min-w-full text-left text-sm">
          <thead className="border-b border-slate-200 text-slate-500">
            <tr>
              <th className="py-2 pr-4 font-medium">Email</th>
              <th className="py-2 pr-4 font-medium">Customer profile</th>
              <th className="py-2 pr-4 font-medium">Role</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="border-b border-slate-100">
                <td className="py-2 pr-4">{u.email}</td>
                <td className="py-2 pr-4">{u.customerId ? "Yes" : "No"}</td>
                <td className="py-2 pr-4">
                  {u.id === admin.id ? (
                    <span className="text-slate-500">{u.role} (you)</span>
                  ) : (
                    <RoleForm userId={u.id} currentRole={u.role} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

async function JobsPanel() {
  const admin = await requirePagePermission("jobs:run", "/admin");
  const jobs = await services.dailyRun.recentJobs(admin);
  return (
    <Card title="Scheduled jobs">
      <p className="mb-4 text-sm text-slate-600">
        Vercel Cron runs the daily job at 07:00 Lagos time: it schedules contributions, sends reminders, collects what
        is due and retries failed payments. Running it again is safe; nothing is charged twice.
      </p>
      <RunJobsForm />
      <div className="mt-4 overflow-x-auto">
        <table className="min-w-full text-left text-sm">
          <thead className="border-b border-slate-200 text-slate-500">
            <tr>
              <th className="py-2 pr-4 font-medium">Job</th>
              <th className="py-2 pr-4 font-medium">Status</th>
              <th className="py-2 pr-4 font-medium">Attempts</th>
              <th className="py-2 pr-4 font-medium">Created</th>
              <th className="py-2 pr-4 font-medium">Last error</th>
            </tr>
          </thead>
          <tbody>
            {jobs.length === 0 && (
              <tr>
                <td colSpan={5} className="py-3 text-slate-500">
                  No jobs yet.
                </td>
              </tr>
            )}
            {jobs.map((j) => (
              <tr key={j.id} className="border-b border-slate-100">
                <td className="py-2 pr-4 font-mono text-xs">{j.type}</td>
                <td className="py-2 pr-4">{j.status}</td>
                <td className="py-2 pr-4">
                  {j.attempts}/{j.maxAttempts}
                </td>
                <td className="py-2 pr-4">
                  {j.createdAt.toLocaleString("en-NG", {
                    dateStyle: "short",
                    timeStyle: "short",
                    timeZone: "Africa/Lagos",
                  })}
                </td>
                <td className="py-2 pr-4 text-xs text-slate-500">{j.lastError ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
