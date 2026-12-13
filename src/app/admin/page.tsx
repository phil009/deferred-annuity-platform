import type { Metadata } from "next";
import { Suspense } from "react";
import { Card, PageHeading, Skeleton } from "@/components/ui";
import { requirePagePermission } from "@/server/auth/session";
import { services } from "@/server/container";
import { RoleForm } from "./role-form";

export const metadata: Metadata = { title: "Admin" };

export default function AdminPage() {
  return (
    <>
      <PageHeading title="Admin" subtitle="Manage who can access the operations dashboard." />
      <Suspense fallback={<Skeleton label="Loading users…" />}>
        <UsersTable />
      </Suspense>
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
