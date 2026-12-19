/**
 * The policy lifecycle as a state machine. Every status change is saved by the policy
 * repository, which calls `assertTransition` first, so an illegal jump (such as activating a
 * policy that was never paid for) is impossible whichever page, job or API asks for it.
 *
 *   Quoted → Pending Payment → Active (Accumulating) → Payout Active ⇄ Payout Suspended
 *      └──────────┴──────────────────┴──────────────────────┴────────────────┴──→ Terminated
 */
export const POLICY_STATUSES = [
  "QUOTED",
  "PENDING_PAYMENT",
  "ACTIVE_ACCUMULATING",
  "PAYOUT_ACTIVE",
  "PAYOUT_SUSPENDED",
  "TERMINATED",
] as const;

export type PolicyStatus = (typeof POLICY_STATUSES)[number];

const TRANSITIONS: Record<PolicyStatus, readonly PolicyStatus[]> = {
  QUOTED: ["PENDING_PAYMENT", "TERMINATED"],
  PENDING_PAYMENT: ["ACTIVE_ACCUMULATING", "TERMINATED"],
  ACTIVE_ACCUMULATING: ["PAYOUT_ACTIVE", "TERMINATED"],
  PAYOUT_ACTIVE: ["PAYOUT_SUSPENDED", "TERMINATED"],
  PAYOUT_SUSPENDED: ["PAYOUT_ACTIVE", "TERMINATED"],
  TERMINATED: [],
};

export function nextStatuses(from: PolicyStatus): readonly PolicyStatus[] {
  return TRANSITIONS[from];
}

export function canTransition(from: PolicyStatus, to: PolicyStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** A refusal here is a bug in the caller, not something a user did. */
export function assertTransition(from: PolicyStatus, to: PolicyStatus): void {
  if (!canTransition(from, to)) throw new Error(`illegal policy status change: ${from} → ${to}`);
}

/** Paid for and not yet ended. */
export function isLive(status: PolicyStatus): boolean {
  return status === "ACTIVE_ACCUMULATING" || status === "PAYOUT_ACTIVE" || status === "PAYOUT_SUSPENDED";
}

export const STATUS_LABELS: Record<PolicyStatus, string> = {
  QUOTED: "Quoted",
  PENDING_PAYMENT: "Pending payment",
  ACTIVE_ACCUMULATING: "Active (accumulating)",
  PAYOUT_ACTIVE: "Payout active",
  PAYOUT_SUSPENDED: "Payout suspended",
  TERMINATED: "Terminated",
};
