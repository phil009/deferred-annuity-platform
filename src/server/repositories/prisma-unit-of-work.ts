import "server-only";
import { db, type DbClient } from "../db";
import { prismaAuditRepository } from "./audit-repository";
import { prismaContributionRepository } from "./contribution-repository";
import { prismaCustomerRepository } from "./customer-repository";
import { prismaDocumentRepository } from "./document-repository";
import { prismaEventRepository } from "./event-repository";
import type { Repositories, UnitOfWork } from "./index";
import { prismaJobRepository } from "./job-repository";
import { prismaNotificationRepository } from "./notification-repository";
import { prismaPayoutRepository } from "./payout-repository";
import { prismaPolicyRepository } from "./policy-repository";
import { prismaProofOfLifeRepository } from "./proof-of-life-repository";
import { prismaRateRepository } from "./rate-repository";
import { prismaUserRepository } from "./user-repository";

export function prismaRepositories(client: DbClient): Repositories {
  return {
    users: prismaUserRepository(client),
    audit: prismaAuditRepository(client),
    customers: prismaCustomerRepository(client),
    rates: prismaRateRepository(client),
    policies: prismaPolicyRepository(client),
    contributions: prismaContributionRepository(client),
    notifications: prismaNotificationRepository(client),
    jobs: prismaJobRepository(client),
    payouts: prismaPayoutRepository(client),
    proofOfLife: prismaProofOfLifeRepository(client),
    documents: prismaDocumentRepository(client),
    events: prismaEventRepository(client),
  };
}

export const prismaUnitOfWork: UnitOfWork = (work) =>
  db().$transaction((tx) => work(prismaRepositories(tx)), {
    isolationLevel: "ReadCommitted",
    // Opening a fresh connection (a cold start, a busy host) can take longer than the 2-second default.
    maxWait: 5_000,
  });
