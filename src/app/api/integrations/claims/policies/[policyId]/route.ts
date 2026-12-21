import { connection, NextResponse } from "next/server";
import { z } from "zod";
import { services } from "@/server/container";
import { env } from "@/server/env";
import { isAuthorizedBearer } from "@/server/http/bearer-auth";
import { errorResponse } from "@/server/http/handler";

const noStore = { "cache-control": "no-store" };
const notFound = () =>
  NextResponse.json({ error: { code: "NOT_FOUND", message: "Policy not found." } }, { status: 404, headers: noStore });

/**
 * The names on a policy, for the Claims System. Server to server: the shared secret is the
 * only way in, there is no user session, and `proxy.ts` does not run on /api routes.
 */
export async function GET(request: Request, { params }: { params: Promise<{ policyId: string }> }) {
  await connection();
  if (!isAuthorizedBearer(request.headers.get("authorization"), env().CLAIMS_API_SECRET)) {
    return NextResponse.json(
      { error: { code: "UNAUTHENTICATED", message: "Not authorized." } },
      { status: 401, headers: noStore },
    );
  }
  const { policyId } = await params;
  if (!z.uuid().safeParse(policyId).success) return notFound();
  try {
    const details = await services.claimsDirectory.policyDetails(policyId);
    return details ? NextResponse.json(details, { headers: noStore }) : notFound();
  } catch (e) {
    return errorResponse(e);
  }
}
