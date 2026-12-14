import { can } from "@/domain/auth/permissions";
import { assertAuthenticated, assertPermission, type CurrentUser } from "../auth/guards";
import { notFound } from "../errors";
import type { UnitOfWork } from "../repositories";
import type { ContributionRecord } from "../repositories/contribution-repository";
import type { CustomerRecord } from "../repositories/customer-repository";
import type { PolicyRecord } from "../repositories/policy-repository";

export interface PolicyDetail {
  policy: PolicyRecord;
  contributions: ContributionRecord[];
}

/** Read side for policies. Every read checks who is asking. */
export interface PolicyService {
  listMine(actor: CurrentUser | null): Promise<PolicyRecord[]>;
  /** For the owner, or staff with `policy:read:any`. Anyone else gets NOT_FOUND, never a hint that it exists. */
  getDetail(actor: CurrentUser | null, policyId: string): Promise<PolicyDetail>;
  myProfile(actor: CurrentUser | null): Promise<CustomerRecord | null>;
}

export function createPolicyService(deps: { uow: UnitOfWork }): PolicyService {
  return {
    async listMine(actorInput) {
      const actor = assertPermission(actorInput, "policy:read:own");
      if (!actor.customerId) return [];
      return deps.uow((r) => r.policies.listByCustomer(actor.customerId!));
    },

    async getDetail(actorInput, policyId) {
      const actor = assertAuthenticated(actorInput);
      return deps.uow(async (r) => {
        const policy = await r.policies.findById(policyId);
        const isOwner =
          policy !== null &&
          can(actor.role, "policy:read:own") &&
          actor.customerId !== null &&
          policy.customerId === actor.customerId;
        if (!policy || !(isOwner || can(actor.role, "policy:read:any"))) throw notFound("Policy");
        return { policy, contributions: await r.contributions.listByPolicy(policy.id) };
      });
    },

    async myProfile(actorInput) {
      const actor = assertPermission(actorInput, "policy:buy");
      return deps.uow((r) => r.customers.findByUserId(actor.id));
    },
  };
}
