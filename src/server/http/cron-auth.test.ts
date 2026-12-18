import { describe, expect, it } from "vitest";
import { isAuthorizedCron } from "./cron-auth";

const secret = "s".repeat(40);

describe("isAuthorizedCron", () => {
  it("accepts the configured secret as a bearer token", () => {
    expect(isAuthorizedCron(`Bearer ${secret}`, secret)).toBe(true);
  });

  it.each([null, "", secret, `Bearer ${secret}x`, `Bearer ${secret.slice(1)}`, `Basic ${secret}`])(
    "rejects %j",
    (h) => {
      expect(isAuthorizedCron(h, secret)).toBe(false);
    },
  );

  it("fails closed when no secret is configured", () => {
    expect(isAuthorizedCron("Bearer ", undefined)).toBe(false);
    expect(isAuthorizedCron("Bearer anything", "")).toBe(false);
  });
});
