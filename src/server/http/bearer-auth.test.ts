import { describe, expect, it } from "vitest";
import { isAuthorizedBearer } from "./bearer-auth";

const secret = "s".repeat(40);

describe("isAuthorizedBearer", () => {
  it("accepts the configured secret as a bearer token", () => {
    expect(isAuthorizedBearer(`Bearer ${secret}`, secret)).toBe(true);
  });

  it.each([null, "", secret, `Bearer ${secret}x`, `Bearer ${secret.slice(1)}`, `Basic ${secret}`])(
    "rejects %j",
    (h) => {
      expect(isAuthorizedBearer(h, secret)).toBe(false);
    },
  );

  it("fails closed when no secret is configured", () => {
    expect(isAuthorizedBearer("Bearer ", undefined)).toBe(false);
    expect(isAuthorizedBearer("Bearer anything", "")).toBe(false);
  });
});
