import { z } from "zod";
import { isValidIsoDate } from "@/domain/calendar";
import { POLICY_STATUSES } from "@/domain/policy/status";

/** The parts of the system the audit log can be filtered by: the first word of each action. */
export const AUDIT_AREAS = {
  policy: "Policies",
  payment: "First payments",
  contribution: "Contributions",
  payout: "Payouts",
  proof_of_life: "Proof of life",
  document: "Documents",
  customer: "Customers",
  user: "Users",
  jobs: "Scheduled jobs",
} as const;
export type AuditArea = keyof typeof AUDIT_AREAS;

export const AUDIT_ACTORS = { CUSTOMER: "Customers", STAFF: "Staff", SYSTEM: "The system" } as const;

/**
 * Filters arrive in the page address, where anyone can type anything. A value that makes no
 * sense is dropped, so a stale or hand-edited link still opens the page.
 */
const orIgnore = <T extends z.ZodType>(schema: T) => schema.optional().catch(undefined);
const text = orIgnore(z.string().trim().min(1).max(100));
const day = orIgnore(z.string().refine(isValidIsoDate));
const after = orIgnore(z.uuid());

const dropEmpty = <T extends object>(value: T) =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

export const policySearchSchema = z
  .object({ q: text, status: orIgnore(z.enum(POLICY_STATUSES)), after })
  .transform(dropEmpty);

export const auditSearchSchema = z
  .object({
    policy: text,
    area: orIgnore(z.enum(Object.keys(AUDIT_AREAS) as AuditArea[])),
    actor: orIgnore(z.enum(Object.keys(AUDIT_ACTORS) as (keyof typeof AUDIT_ACTORS)[])),
    from: day,
    to: day,
    after,
  })
  .transform(dropEmpty);
