import "server-only";
import { env } from "./env";
import { newPolicyNumber } from "./ids";
import { mockKycVerifier, ninHasher } from "./kyc/kyc-verifier";
import { MockPaymentGateway } from "./payments/mock-payment-gateway";
import { prismaUnitOfWork } from "./repositories/prisma-unit-of-work";
import { createAuthService } from "./services/auth-service";
import { createPolicyService } from "./services/policy-service";
import type { Features } from "./services/pricing";
import { createPurchaseService } from "./services/purchase-service";
import { createQuoteService } from "./services/quote-service";
import { createUserAdminService } from "./services/user-admin-service";
import { supabaseAuthProvider } from "./supabase/supabase-auth-provider";

/**
 * Composition root: the only place production implementations are wired together.
 * Route handlers and server actions get services from here; tests build services
 * with in-memory repositories and fakes instead.
 *
 * Environment-dependent values are read lazily (as functions), so importing this
 * module during `next build` does not require runtime secrets.
 */
const clock = () => new Date();
const features = (): Features => ({ incomeEscalation: env().FEATURE_INCOME_ESCALATION });

export const services = {
  auth: createAuthService({ provider: supabaseAuthProvider, uow: prismaUnitOfWork }),
  userAdmin: createUserAdminService({ uow: prismaUnitOfWork }),
  quotes: createQuoteService({ uow: prismaUnitOfWork, clock, features }),
  policies: createPolicyService({ uow: prismaUnitOfWork }),
  purchase: createPurchaseService({
    uow: prismaUnitOfWork,
    clock,
    features,
    payments: new MockPaymentGateway(),
    kyc: mockKycVerifier,
    hashNin: (nin) => ninHasher(env().NIN_HASH_SECRET)(nin),
    newPolicyNumber,
  }),
};

export { features };
