import type { UnitOfWork } from "../../repositories";
import type { ClaimsPolicyDetails } from "./contract";

export interface ClaimsDirectory {
  /**
   * The names on a policy, for the Claims System. Only for a policy that has raised a claim:
   * otherwise null, as for an unknown policy. Every answer is audited.
   */
  policyDetails(policyId: string): Promise<ClaimsPolicyDetails | null>;
}

export function createClaimsDirectory(deps: { uow: UnitOfWork }): ClaimsDirectory {
  return {
    async policyDetails(policyId) {
      return deps.uow(async (r) => {
        const raised = (await r.events.listByPolicy(policyId)).some((e) => e.type === "ClaimRaised");
        const policy = raised ? await r.policies.findById(policyId) : null;
        const customer = policy && (await r.customers.findById(policy.customerId));
        if (!policy || !customer) return null;

        await r.audit.append({
          actorId: null,
          actorRole: null,
          action: "claims.policy_details_read",
          entityType: "policy",
          entityId: policy.id,
          metadata: { beneficiaries: policy.beneficiaries.length },
        });
        return {
          policyId: policy.id,
          policyholder: { id: customer.id, fullName: customer.fullName, dateOfBirth: customer.dateOfBirth },
          beneficiaries: policy.beneficiaries.map(({ id, fullName, relationship }) => ({ id, fullName, relationship })),
        };
      });
    },
  };
}
