import { connection, NextResponse } from "next/server";
import { db } from "@/server/db";

/** Liveness and database check for deploy smoke tests. Public, and returns no internals. */
export async function GET() {
  await connection();
  try {
    await db().$queryRaw`SELECT 1`;
    return NextResponse.json({ status: "ok" });
  } catch {
    return NextResponse.json({ status: "degraded" }, { status: 503 });
  }
}
