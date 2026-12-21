import { signClaimsWebhook, type ClaimsEvent } from "./contract";

export type DeliveryResult =
  | { outcome: "delivered" }
  /** Worth trying again: the Claims System is down, busy or not configured yet. */
  | { outcome: "retry"; reason: string }
  /** The Claims System says the event itself is invalid. Sending it again cannot help. */
  | { outcome: "rejected"; reason: string };

export interface ClaimsWebhook {
  send(event: ClaimsEvent): Promise<DeliveryResult>;
}

const TIMEOUT_MS = 10_000;

export function createHttpClaimsWebhook(config: {
  url: string;
  secret: string;
  fetch?: typeof fetch;
  now?: () => Date;
}): ClaimsWebhook {
  const request = config.fetch ?? fetch;
  const now = config.now ?? (() => new Date());
  return {
    async send(event) {
      const body = JSON.stringify(event);
      // A new timestamp on every attempt: the Claims System refuses anything five minutes old.
      const timestamp = String(Math.floor(now().getTime() / 1000));
      let res: Response;
      try {
        res = await request(config.url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-lifecore-timestamp": timestamp,
            "x-lifecore-signature": signClaimsWebhook(config.secret, timestamp, body),
          },
          body,
          redirect: "error", // never send a signed event somewhere else
          cache: "no-store",
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (e) {
        return { outcome: "retry", reason: `No answer from the Claims System: ${(e as Error).name}` };
      }
      if (res.ok) return { outcome: "delivered" };

      const detail = (await res.text().catch(() => "")).slice(0, 500);
      const reason = `The Claims System answered ${res.status}${detail ? `: ${detail}` : ""}`;
      // 401 (wrong secret), 404 (wrong address) and 503 (not configured) are fixed by configuration, so keep trying.
      return res.status === 422 ? { outcome: "rejected", reason } : { outcome: "retry", reason };
    },
  };
}
