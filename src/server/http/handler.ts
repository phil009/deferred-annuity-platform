import "server-only";
import { connection, NextResponse } from "next/server";
import type { z } from "zod";
import type { Permission } from "@/domain/auth/permissions";
import { getCurrentUser } from "../auth/session";
import { assertPermission, type CurrentUser } from "../auth/guards";
import { AppError, isAppError } from "../errors";

type Ctx<P> = { user: CurrentUser; params: P; request: Request };

/**
 * Wraps a route handler so it cannot skip authorization: every protected route
 * declares the permission it needs, and errors map to safe JSON responses.
 */
export function withPermission<P = Record<string, string>>(
  permission: Permission,
  handler: (ctx: Ctx<P>) => Promise<Response>,
) {
  return async (request: Request, context: { params: Promise<P> }) => {
    // Protected routes are per-user: never prerender or cache them.
    await connection();
    try {
      const user = assertPermission(await getCurrentUser(), permission);
      return await handler({ user, params: await context.params, request });
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export async function parseJson<S extends z.ZodType>(request: Request, schema: S): Promise<z.infer<S>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new AppError("VALIDATION", "Request body must be valid JSON.");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new AppError("VALIDATION", "Invalid request.", {
      issues: parsed.error.issues.map((i) => ({ path: i.path, message: i.message })),
    });
  }
  return parsed.data;
}

export function errorResponse(e: unknown): Response {
  if (isAppError(e)) {
    return NextResponse.json({ error: { code: e.code, message: e.message, ...e.details } }, { status: e.httpStatus });
  }
  // Unknown errors are logged server-side; the client gets no internals.
  console.error(e);
  return NextResponse.json({ error: { code: "INTERNAL", message: "Something went wrong." } }, { status: 500 });
}
