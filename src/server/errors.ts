/**
 * Typed application errors. Services throw these; route handlers and server
 * actions translate them to HTTP status codes or form messages in one place,
 * so internal details never leak to the client.
 */
export type AppErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION"
  | "CONFLICT"
  | "INVALID_STATE"
  | "PAYMENT_FAILED"
  | "UNAVAILABLE";

const HTTP_STATUS: Record<AppErrorCode, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION: 400,
  CONFLICT: 409,
  INVALID_STATE: 409,
  PAYMENT_FAILED: 402,
  UNAVAILABLE: 503,
};

export class AppError extends Error {
  constructor(
    public readonly code: AppErrorCode,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
  }

  get httpStatus(): number {
    return HTTP_STATUS[this.code];
  }
}

export const unauthenticated = () => new AppError("UNAUTHENTICATED", "Sign in to continue.");
export const forbidden = () => new AppError("FORBIDDEN", "You do not have access to this resource.");
/** Used for resources the caller may not see, so their existence is not revealed. */
export const notFound = (what = "Resource") => new AppError("NOT_FOUND", `${what} not found.`);

/** A validation failure tied to form fields, shown next to each field. */
export const validationError = (message: string, fieldErrors: Record<string, string[]>) =>
  new AppError("VALIDATION", message, { fieldErrors });

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}
