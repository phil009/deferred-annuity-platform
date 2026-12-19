import type { PolicyStatus } from "@/domain/policy/status";
import type { Repositories, UnitOfWork } from "../repositories";
import type { PolicyPage, PolicyRecord } from "../repositories/policy-repository";

const PAGE_SIZE = 200;

/** Walks every policy in a status, page by page, so no policy is missed however many there are. */
export async function* policiesByStatus(
  uow: UnitOfWork,
  status: PolicyStatus,
  filter: Pick<PolicyPage, "payoutStartsBy"> = {},
  pageSize = PAGE_SIZE,
): AsyncGenerator<PolicyRecord> {
  let afterId: string | undefined;
  for (;;) {
    const page = await uow((r) => r.policies.listByStatus(status, { take: pageSize, afterId, ...filter }));
    yield* page;
    if (page.length < pageSize) return;
    afterId = page.at(-1)!.id;
  }
}

/** The user who owns a policy: who its notifications go to. */
export async function ownerUserId(repos: Repositories, policy: PolicyRecord): Promise<string> {
  const customer = await repos.customers.findById(policy.customerId);
  if (!customer) throw new Error(`policy ${policy.id} has no customer`);
  return customer.userId;
}

/** Thrown inside a unit of work to undo it when the facts changed underneath it. */
class Abandon extends Error {}

export const abandon = (why: string): never => {
  throw new Abandon(why);
};

/** Runs a unit of work; if it abandons, everything is rolled back and `fallback` is returned. */
export async function orElse<T, F>(
  uow: UnitOfWork,
  fallback: F,
  work: (repos: Repositories) => Promise<T>,
): Promise<T | F> {
  try {
    return await uow(work);
  } catch (e) {
    if (e instanceof Abandon) return fallback;
    throw e;
  }
}

/** ISO calendar date → "5 January 2027", for messages to customers. */
export const formatDay = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-NG", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
