import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Checks an `Authorization: Bearer <secret>` header: Vercel Cron's, or the Claims System's.
 * Fails closed: with no secret configured, nothing is authorized. Hashing both sides first
 * gives equal-length inputs, so the comparison takes the same time whatever is sent.
 */
export function isAuthorizedBearer(authorization: string | null, secret: string | undefined): boolean {
  if (!secret || !authorization?.startsWith("Bearer ")) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(authorization.slice("Bearer ".length)), digest(secret));
}
