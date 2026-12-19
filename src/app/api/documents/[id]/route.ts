import { connection, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/server/auth/session";
import { services } from "@/server/container";
import { notFound } from "@/server/errors";
import { errorResponse } from "@/server/http/handler";

/**
 * Opens a private document: checks who is asking, then redirects to a signed URL that
 * expires after 60 seconds. Pages link here rather than embedding signed URLs, so a link is
 * created only when someone clicks, and each staff view is audited.
 */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const { id } = await context.params;
    if (!z.uuid().safeParse(id).success) throw notFound("Document");
    const url = await services.proofOfLife.documentUrl(await getCurrentUser(), id);
    return NextResponse.redirect(url, { status: 307, headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
