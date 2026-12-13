import "server-only";
import { db, type DbClient } from "../db";
import { prismaAuditRepository } from "./audit-repository";
import type { Repositories, UnitOfWork } from "./index";
import { prismaUserRepository } from "./user-repository";

export function prismaRepositories(client: DbClient): Repositories {
  return {
    users: prismaUserRepository(client),
    audit: prismaAuditRepository(client),
  };
}

export const prismaUnitOfWork: UnitOfWork = (work) =>
  db().$transaction((tx) => work(prismaRepositories(tx)), { isolationLevel: "ReadCommitted" });
