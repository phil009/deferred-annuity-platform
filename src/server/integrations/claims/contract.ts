import { createHmac } from "node:crypto";
import type { DomainEventRecord } from "../../repositories/event-repository";

/**
 * Our side of the contract with the Claims System (version 1).
 *
 * Events go to its webhook, signed with ANNUITY_WEBHOOK_SECRET. It calls back for the names on a
 * policy, with CLAIMS_API_SECRET. Payloads carry ids and figures only.
 */
export const CONTRACT_VERSION = 1;

export interface ClaimsEvent {
  version: typeof CONTRACT_VERSION;
  /** The outbox row's id. The same on every attempt, so the Claims System can ignore repeats. */
  id: string;
  type: DomainEventRecord["type"];
  occurredAt: string;
  policyId: string;
  payload: Record<string, unknown>;
}

export function toClaimsEvent(event: DomainEventRecord): ClaimsEvent {
  return {
    version: CONTRACT_VERSION,
    id: event.id,
    type: event.type,
    occurredAt: event.occurredAt.toISOString(),
    policyId: event.policyId,
    payload: event.payload,
  };
}

/** Lowercase hex HMAC-SHA256 of `timestamp + "." + body`, over the exact bytes sent. */
export function signClaimsWebhook(secret: string, timestamp: string, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

/** The answer to "who are the people on this policy?". No phone numbers: the Claims System has no use for them. */
export interface ClaimsPolicyDetails {
  policyId: string;
  policyholder: { id: string; fullName: string; dateOfBirth: string };
  beneficiaries: { id: string; fullName: string; relationship: string | null }[];
}
