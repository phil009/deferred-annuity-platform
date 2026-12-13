import { describe, expect, it } from "vitest";
import { safeRedirectPath } from "./safe-redirect";

describe("safeRedirectPath", () => {
  it("keeps same-site relative paths", () => {
    expect(safeRedirectPath("/dashboard", "/")).toBe("/dashboard");
    expect(safeRedirectPath("/policies/abc?tab=payouts", "/")).toBe("/policies/abc?tab=payouts");
  });

  it.each([
    ["absolute URL", "https://evil.example"],
    ["protocol-relative URL", "//evil.example"],
    ["backslash trick", "/\\evil.example"],
    ["javascript URL", "javascript:alert(1)"],
    ["embedded newline", "/\n/evil.example"],
    ["empty string", ""],
    ["non-string", 42],
    ["undefined", undefined],
  ])("falls back for %s", (_label, input) => {
    expect(safeRedirectPath(input, "/dashboard")).toBe("/dashboard");
  });
});
