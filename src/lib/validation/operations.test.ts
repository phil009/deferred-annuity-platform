import { describe, expect, it } from "vitest";
import { auditSearchSchema, policySearchSchema } from "./operations";

const ID = "0193c1de-0000-7000-8000-000000000000";

describe("search parameters", () => {
  it("accepts a full, valid search", () => {
    expect(policySearchSchema.parse({ q: " grace ", status: "PAYOUT_ACTIVE", after: ID })).toEqual({
      q: "grace",
      status: "PAYOUT_ACTIVE",
      after: ID,
    });
    const audit = { policy: "LCA-1", area: "payout", actor: "STAFF", from: "2026-12-01", to: "2026-12-19" };
    expect(auditSearchSchema.parse(audit)).toEqual(audit);
  });

  it("ignores anything hand-edited or left blank instead of failing the page", () => {
    expect(policySearchSchema.parse({ q: "", status: "NOPE", after: "1 OR 1=1" })).toEqual({});
    expect(policySearchSchema.parse({ q: ["a", "b"] })).toEqual({});
    expect(policySearchSchema.parse({ q: "x".repeat(101) })).toEqual({});
    expect(auditSearchSchema.parse({ policy: "", area: "", actor: "", from: "2026-02-30", to: "soon" })).toEqual({});
  });
});
