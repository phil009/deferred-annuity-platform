import "server-only";
import { db, type DbClient } from "../db";
import { prismaAuditRepository } from "./audit-repository";
import { prismaContributionRepository } from "./contribution-repository";
import { prismaCustomerRepository } from "./customer-repository";
import type { Repositories, UnitOfWork } from "./index";
import { prismaJobRepository } from "./job-repository";
import { prismaNotificationRepository } from "./notification-repository";
import { prismaPolicyRepository } from "./policy-repository";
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
  };
}

export const prismaUnitOfWork: UnitOfWork = (work) =>
  db().$transaction((tx) => work(prismaRepositories(tx)), { isolationLevel: "ReadCommitted" });
