import { describe, expect, it } from "vitest";
import { changeRoleSchema, passwordSchema, signUpSchema } from "./auth";

describe("passwordSchema", () => {
  it("accepts a password that meets the policy", () => {
    expect(passwordSchema.safeParse("Annuity2026x").success).toBe(true);
  });

  it.each(["short1A", "alllowercase123", "ALLUPPERCASE123", "NoDigitsHereAtAll"])("rejects %s", (pw) => {
    expect(passwordSchema.safeParse(pw).success).toBe(false);
  });
});

describe("signUpSchema", () => {
  it("normalises the email address", () => {
    const r = signUpSchema.parse({
      email: "Ada@Example.COM",
      password: "Annuity2026x",
      confirmPassword: "Annuity2026x",
    });
    expect(r.email).toBe("ada@example.com");
  });

  it("reports mismatched passwords on the confirm field", () => {
    const r = signUpSchema.safeParse({ email: "a@b.co", password: "Annuity2026x", confirmPassword: "Different2026x" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(["confirmPassword"]);
  });
});

describe("changeRoleSchema", () => {
  it("rejects unknown roles, so a form cannot invent a role", () => {
    expect(
      changeRoleSchema.safeParse({ userId: "0193d1a2-7c5e-7a10-8000-000000000001", role: "SUPERUSER" }).success,
    ).toBe(false);
  });
});
