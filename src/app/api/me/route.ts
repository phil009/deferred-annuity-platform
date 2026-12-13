import { NextResponse } from "next/server";
import { withPermission } from "@/server/http/handler";

/** Example protected API route: returns the caller's identity and role. */
export const GET = withPermission("policy:read:own", async ({ user }) =>
  NextResponse.json({ id: user.id, email: user.email, role: user.role }),
);
