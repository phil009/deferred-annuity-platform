import { randomUUID } from "node:crypto";
import { connection, NextResponse } from "next/server";
import { services } from "@/server/container";
import { env } from "@/server/env";
import { errorResponse } from "@/server/http/handler";
import { isAuthorizedBearer } from "@/server/http/bearer-auth";

/** Gives the daily run time to work through its batch. */
export const maxDuration = 60;

/**
 * Daily job run, called by Vercel Cron (see vercel.json). The shared secret is the only way
 * in: there is no user session here. Running it twice is safe: every step is idempotent.
 */
export async function GET(request: Request) {
  await connection();
  if (!isAuthorizedBearer(request.headers.get("authorization"), env().CRON_SECRET)) {
    return NextResponse.json({ error: { code: "UNAUTHENTICATED", message: "Not authorized." } }, { status: 401 });
  }
  try {
    const summary = await services.dailyRun.run({ actor: null, workerId: `cron-${randomUUID()}` });
    return NextResponse.json({ status: "ok", summary });
  } catch (e) {
    return errorResponse(e);
  }
}
