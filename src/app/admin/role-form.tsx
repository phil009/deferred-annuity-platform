"use client";

import { useActionState } from "react";
import type { AppRole } from "@/domain/auth/permissions";
import { changeRoleAction } from "@/server/actions/admin-actions";

const LABELS: Record<AppRole, string> = {
  CUSTOMER: "Customer",
  OPERATIONS_OFFICER: "Operations officer",
  ADMIN: "Admin",
};

export function RoleForm({ userId, currentRole }: { userId: string; currentRole: AppRole }) {
  const [state, action, pending] = useActionState(changeRoleAction, { status: "idle" });

  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="userId" value={userId} />
      <label className="sr-only" htmlFor={`role-${userId}`}>
        Role
      </label>
      <select
        id={`role-${userId}`}
        name="role"
        defaultValue={currentRole}
        className="rounded-md border border-slate-300 px-2 py-1 text-sm"
      >
        {(Object.keys(LABELS) as AppRole[]).map((r) => (
          <option key={r} value={r}>
            {LABELS[r]}
          </option>
        ))}
      </select>
      <button
        type="submit"
        disabled={pending}
        className="rounded-md border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50"
      >
        Save
      </button>
      {state.status === "error" && <span className="text-xs text-red-600">{state.message}</span>}
      {state.status === "success" && <span className="text-xs text-green-700">{state.message}</span>}
    </form>
  );
}
