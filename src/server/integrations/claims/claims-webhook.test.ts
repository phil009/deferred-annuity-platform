import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createHttpClaimsWebhook } from "./claims-webhook";
import { signClaimsWebhook, type ClaimsEvent } from "./contract";

const secret = "test-secret-that-is-long-enough-1234";
const event: ClaimsEvent = {
  version: 1,
  id: "0193b0a0-0000-7000-8000-0000000000e1",
  type: "ClaimRaised",
  occurredAt: "2026-12-10T09:00:00.000Z",
  policyId: "0193b0a0-0000-7000-8000-000000000001",
  payload: { policyNumber: "LCA-7K3M-Q9PX" },
};

describe("signClaimsWebhook", () => {
  it("matches a signature computed independently with openssl", () => {
    // printf '%s' '1765000000.{"a":1}' | openssl dgst -sha256 -hmac "$secret"
    expect(signClaimsWebhook(secret, "1765000000", '{"a":1}')).toBe(
      "e3fff4f5a44b1ef81400091e0e27a5065dc0366ce829882ca448aeafeef7730d",
    );
  });
});

/** Records each request and answers with the next status in the list. */
function fakeFetch(...statuses: number[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init! });
    const status = statuses[Math.min(calls.length, statuses.length) - 1];
    const body = status === 422 ? '{"error":"payload.beneficiaries: Shares must total 10000."}' : "{}";
    return new Response(status === 204 ? null : body, { status });
  }) as typeof fetch;
  return { fn, calls };
}

describe("createHttpClaimsWebhook", () => {
  it("posts the event, signed over the exact body, with a fresh timestamp each time", async () => {
    let now = new Date("2026-12-21T09:00:00Z");
    const { fn, calls } = fakeFetch(200);
    const webhook = createHttpClaimsWebhook({ url: "http://claims.test/hook", secret, fetch: fn, now: () => now });

    await webhook.send(event);
    now = new Date("2026-12-21T09:10:00Z");
    await webhook.send(event);

    const headers = calls.map((c) => c.init.headers as Record<string, string>);
    expect(calls[0].url).toBe("http://claims.test/hook");
    expect(calls[0].init).toMatchObject({ method: "POST", redirect: "error" });
    expect(JSON.parse(calls[0].init.body as string)).toEqual(event);
    expect(headers[0]["content-type"]).toBe("application/json");
    expect(headers.map((h) => h["x-lifecore-timestamp"])).toEqual(["1797843600", "1797844200"]);
    for (const [i, h] of headers.entries()) {
      expect(h["x-lifecore-signature"]).toBe(
        signClaimsWebhook(secret, h["x-lifecore-timestamp"], calls[i].init.body as string),
      );
    }
  });

  it.each([
    [200, "delivered"],
    [204, "delivered"],
    [422, "rejected"],
    [401, "retry"],
    [404, "retry"],
    [503, "retry"],
    [500, "retry"],
  ])("treats %i as %s", async (status, outcome) => {
    const webhook = createHttpClaimsWebhook({ url: "http://claims.test/hook", secret, fetch: fakeFetch(status).fn });
    expect(await webhook.send(event)).toMatchObject({ outcome });
  });

  it("keeps the Claims System's reason for refusing an event", async () => {
    const webhook = createHttpClaimsWebhook({ url: "http://claims.test/hook", secret, fetch: fakeFetch(422).fn });
    expect(await webhook.send(event)).toEqual({
      outcome: "rejected",
      reason: 'The Claims System answered 422: {"error":"payload.beneficiaries: Shares must total 10000."}',
    });
  });

  it("retries when there is no answer at all", async () => {
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    const webhook = createHttpClaimsWebhook({ url: "http://claims.test/hook", secret, fetch: down });
    expect(await webhook.send(event)).toMatchObject({ outcome: "retry" });
  });
});

describe("over real HTTP", () => {
  let close: () => void = () => {};
  afterEach(() => close());

  it("sends headers and body that a receiver can verify byte for byte", async () => {
    const received: { headers: Record<string, string | string[] | undefined>; body: string }[] = [];
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        received.push({ headers: req.headers, body: Buffer.concat(chunks).toString("utf8") });
        res.writeHead(200, { "content-type": "application/json" }).end('{"data":{"received":true}}');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    close = () => server.close();
    const { port } = server.address() as AddressInfo;

    const webhook = createHttpClaimsWebhook({ url: `http://127.0.0.1:${port}/api/webhooks/annuity`, secret });
    expect(await webhook.send(event)).toEqual({ outcome: "delivered" });

    const [{ headers, body }] = received;
    const timestamp = String(headers["x-lifecore-timestamp"]);
    expect(Math.abs(Date.now() / 1000 - Number(timestamp))).toBeLessThan(5);
    expect(headers["x-lifecore-signature"]).toBe(signClaimsWebhook(secret, timestamp, body));
    expect(JSON.parse(body)).toEqual(event);
  });

  it("refuses to follow a redirect with a signed event", async () => {
    const server = createServer((_req, res) => res.writeHead(307, { location: "http://example.com/" }).end());
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    close = () => server.close();
    const { port } = server.address() as AddressInfo;

    const webhook = createHttpClaimsWebhook({ url: `http://127.0.0.1:${port}/`, secret });
    expect(await webhook.send(event)).toMatchObject({ outcome: "retry" });
  });
});
