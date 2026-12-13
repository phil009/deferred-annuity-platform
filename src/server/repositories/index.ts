import type { AuditRepository } from "./audit-repository";
import type { UserRepository } from "./user-repository";

/** Every repository a service can use. Grows phase by phase. */
export interface Repositories {
  users: UserRepository;
  audit: AuditRepository;
}

/**
 * Runs `work` atomically. Services do every state change and its audit entry
 * inside one unit of work, so a change can never be saved without its audit trail.
 */
export type UnitOfWork = <T>(work: (repos: Repositories) => Promise<T>) => Promise<T>;
