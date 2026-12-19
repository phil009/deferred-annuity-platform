import { addDays, startOfDayInLagos, type IsoDate } from "@/domain/calendar";
import type { PolicyStatus } from "@/domain/policy/status";
import type { AuditArea } from "@/lib/validation/operations";
import { assertPermission, type CurrentUser } from "../auth/guards";
import { notFound } from "../errors";
import type { UnitOfWork } from "../repositories";
import type { AuditActor, AuditRecord } from "../repositories/audit-repository";
import type { CustomerRecord } from "../repositories/customer-repository";
import type { DomainEventRecord } from "../repositories/event-repository";
import type { PolicyListItem, StatusHistoryEntry } from "../repositories/policy-repository";
import { normalizePolicyNumber } from "./death-service";

export const POLICIES_PER_PAGE = 20;
export const AUDIT_ENTRIES_PER_PAGE = 50;

export interface Page<T> {
  items: T[];
  /** Pass as `afterId` for the next page; null on the last one. */
  nextId: string | null;
}

export interface Overview {
  policies: Record<PolicyStatus, number>;
  reviewsWaiting: number;
  failedPayouts: number;
  deadJobs: number;
}

export interface PolicyFile {
  customer: CustomerRecord & { email: string };
  /** Oldest first. */
  history: StatusHistoryEntry[];
  events: DomainEventRecord[];
  otherOpenPolicies: { id: string; policyNumber: string }[];
}

export interface AuditFilters {
  policyNumber?: string;
  area?: AuditArea;
  actor?: AuditActor;
  /** Calendar days in Lagos, both inclusive. */
  from?: IsoDate;
  to?: IsoDate;
  afterId?: string;
}

/** What staff see. Every method needs a staff permission. */
export interface OperationsService {
  overview(actor: CurrentUser | null): Promise<Overview>;
  searchPolicies(
    actor: CurrentUser | null,
    query: { text?: string; status?: PolicyStatus; afterId?: string },
  ): Promise<Page<PolicyListItem>>;
  /** The staff side of a policy. It holds personal details, so opening it is audited. */
  policyFile(actor: CurrentUser | null, policyId: string): Promise<PolicyFile>;
  auditTrail(actor: CurrentUser | null, filters: AuditFilters): Promise<Page<AuditRecord>>;
}

/** Reads one row more than it shows, which tells it whether there is another page. */
async function paged<T extends { id: string }>(size: number, read: (take: number) => Promise<T[]>): Promise<Page<T>> {
  const rows = await read(size + 1);
  const items = rows.slice(0, size);
  return { items, nextId: rows.length > size ? items.at(-1)!.id : null };
}

export function createOperationsService(deps: { uow: UnitOfWork }): OperationsService {
  return {
    async overview(actorInput) {
      assertPermission(actorInput, "policy:read:any");
      return deps.uow(async (repos) => ({
        policies: await repos.policies.countByStatus(),
        reviewsWaiting: await repos.proofOfLife.countSubmitted(),
        failedPayouts: await repos.payouts.countFailed(),
        deadJobs: await repos.jobs.countDead(),
      }));
    },

    async searchPolicies(actorInput, { text, status, afterId }) {
      assertPermission(actorInput, "policy:read:any");
      return deps.uow((repos) =>
        paged(POLICIES_PER_PAGE, (take) =>
          repos.policies.search({ text: text?.trim() || undefined, status, afterId, take }),
        ),
      );
    },

    async policyFile(actorInput, policyId) {
      const actor = assertPermission(actorInput, "policy:read:any");
      return deps.uow(async (repos) => {
        const policy = await repos.policies.findById(policyId);
        const customer = policy && (await repos.customers.findById(policy.customerId));
        const user = customer && (await repos.users.findById(customer.userId));
        if (!policy || !customer || !user) throw notFound("Policy");

        await repos.audit.append({
          actorId: actor.id,
          actorRole: actor.role,
          action: "policy.viewed",
          entityType: "policy",
          entityId: policy.id,
        });
        return {
          customer: { ...customer, email: user.email },
          history: await repos.policies.history(policy.id),
          events: await repos.events.listByPolicy(policy.id),
          otherOpenPolicies: (await repos.policies.listByCustomer(customer.id))
            .filter((p) => p.id !== policy.id && p.status !== "TERMINATED")
            .map(({ id, policyNumber }) => ({ id, policyNumber })),
        };
      });
    },

    async auditTrail(actorInput, { policyNumber, area, actor, from, to, afterId }) {
      assertPermission(actorInput, "audit:read");
      return deps.uow(async (repos) => {
        let policyId: string | undefined;
        if (policyNumber?.trim()) {
          const found = await repos.policies.findIdByNumber(normalizePolicyNumber(policyNumber));
          if (!found) return { items: [], nextId: null };
          policyId = found;
        }
        return paged(AUDIT_ENTRIES_PER_PAGE, (take) =>
          repos.audit.list({
            policyId,
            actionPrefix: area && `${area}.`,
            actor,
            from: from ? startOfDayInLagos(from) : undefined,
            before: to ? startOfDayInLagos(addDays(to, 1)) : undefined,
            afterId,
            take,
          }),
        );
      });
    },
  };
}
