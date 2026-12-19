import type { AuditRepository } from "./audit-repository";
import type { ContributionRepository } from "./contribution-repository";
import type { CustomerRepository } from "./customer-repository";
import type { DocumentRepository } from "./document-repository";
import type { EventRepository } from "./event-repository";
import type { JobRepository } from "./job-repository";
import type { NotificationRepository } from "./notification-repository";
import type { PayoutRepository } from "./payout-repository";
import type { PolicyRepository } from "./policy-repository";
import type { ProofOfLifeRepository } from "./proof-of-life-repository";
import type { RateRepository } from "./rate-repository";
import type { UserRepository } from "./user-repository";

/** Every repository a service can use. Grows phase by phase. */
export interface Repositories {
  users: UserRepository;
  audit: AuditRepository;
  customers: CustomerRepository;
  rates: RateRepository;
  policies: PolicyRepository;
  contributions: ContributionRepository;
  notifications: NotificationRepository;
  jobs: JobRepository;
  payouts: PayoutRepository;
  proofOfLife: ProofOfLifeRepository;
  documents: DocumentRepository;
  events: EventRepository;
}

/**
 * Runs `work` atomically. Services do every state change and its audit entry
 * inside one unit of work, so a change can never be saved without its audit trail.
 */
export type UnitOfWork = <T>(work: (repos: Repositories) => Promise<T>) => Promise<T>;
