import "server-only";
import { z } from "zod";
import { isAppError } from "../errors";

/** What every server action returns to its form. Never throws to the client. */
export type ActionState<T = undefined> =
  | { status: "idle" }
  | { status: "success"; data: T; message?: string }
  | { status: "error"; message: string; fieldErrors?: Record<string, string[] | undefined> };

/**
 * Parses FormData with a Zod schema and maps errors to form state.
 * Authorization happens inside the service the action calls (every service
 * method takes the current user and checks permissions itself), so an action
 * cannot reach data without a check even if this wrapper were bypassed.
 */
export async function runAction<S extends z.ZodType, T>(
  schema: S,
  formData: FormData,
  work: (input: z.infer<S>) => Promise<T>,
): Promise<ActionState<T>> {
  const parsed = schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return {
      status: "error",
      message: "Please correct the highlighted fields.",
      fieldErrors: z.flattenError(parsed.error).fieldErrors as Record<string, string[] | undefined>,
    };
  }
  try {
    return { status: "success", data: await work(parsed.data) };
  } catch (e) {
    if (isAppError(e)) {
      const fieldErrors = e.details?.fieldErrors as Record<string, string[] | undefined> | undefined;
      return { status: "error", message: e.message, ...(fieldErrors ? { fieldErrors } : {}) };
    }
    console.error(e);
    return { status: "error", message: "Something went wrong. Please try again." };
  }
}
