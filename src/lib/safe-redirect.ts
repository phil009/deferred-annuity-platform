/**
 * Only allow same-site relative paths after sign-in, so `/login?next=https://evil.example`
 * (an open redirect) cannot be used for phishing.
 */
export function safeRedirectPath(next: unknown, fallback: string): string {
  if (typeof next !== "string" || next.length === 0 || next.length > 512) return fallback;
  if (!next.startsWith("/")) return fallback;
  // "//host" and "/\host" are treated as absolute URLs by browsers.
  if (next.startsWith("//") || next.startsWith("/\\")) return fallback;
  // Reject control characters, which some browsers strip.
  if (/[\u0000-\u001F\u007F]/.test(next)) return fallback;
  return next;
}
