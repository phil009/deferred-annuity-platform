import "server-only";
import { prismaUnitOfWork } from "./repositories/prisma-unit-of-work";
import { createAuthService } from "./services/auth-service";
import { createUserAdminService } from "./services/user-admin-service";
import { supabaseAuthProvider } from "./supabase/supabase-auth-provider";

/**
 * Composition root: the only place production implementations are wired together.
 * Route handlers and server actions get services from here; tests build services
 * with in-memory repositories and fakes instead.
 */
export const services = {
  auth: createAuthService({ provider: supabaseAuthProvider, uow: prismaUnitOfWork }),
  userAdmin: createUserAdminService({ uow: prismaUnitOfWork }),
};
