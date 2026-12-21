import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { at, Harness, officer } from "../../../../tests/support/service-harness";
import { createClaimsDirectory } from "./policy-directory";

let h: Harness;
beforeEach(() => {
  h = new Harness();
});

describe("the policy lookup for the Claims System", () => {
  it("names the policyholder and beneficiaries, without phone numbers, and audits the read", async () => {
    const { policyId } = await h.buy();
    h.now = at("2027-02-01");
    await h.reportDeath(officer, policyId, "2027-01-20");
    const policy = h.policy(policyId);

    const details = await createClaimsDirectory({ uow: h.uow }).policyDetails(policyId);

    expect(details).toEqual({
      policyId,
      policyholder: { id: policy.customerId, fullName: "Customer 1", dateOfBirth: "1966-03-15" },
      beneficiaries: [{ id: policy.beneficiaries[0].id, fullName: "Chidi Nwosu", relationship: "Spouse" }],
    });
    expect(JSON.stringify(details)).not.toContain("080");
    expect(h.audited("claims.policy_details_read")).toMatchObject([{ actorId: null, entityId: policyId }]);
  });

  it("answers nothing for a policy that has not raised a claim", async () => {
    const { policyId } = await h.buy();
    expect(await createClaimsDirectory({ uow: h.uow }).policyDetails(policyId)).toBeNull();
    expect(h.audited("claims.policy_details_read")).toEqual([]);
  });

  it("answers nothing for an unknown policy", async () => {
    expect(await createClaimsDirectory({ uow: h.uow }).policyDetails(randomUUID())).toBeNull();
  });
});
