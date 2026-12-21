import "server-only";
import { env } from "./env";
import { newPolicyNumber } from "./ids";
import { mockKycVerifier, ninHasher } from "./kyc/kyc-verifier";
import { MockPaymentGateway } from "./payments/mock-payment-gateway";
import { MockPayoutGateway } from "./payments/mock-payout-gateway";
import { prismaUnitOfWork } from "./repositories/prisma-unit-of-work";
import { createHttpClaimsWebhook } from "./integrations/claims/claims-webhook";
import { createEventDelivery } from "./integrations/claims/event-delivery";
import { createClaimsDirectory } from "./integrations/claims/policy-directory";
import { createDailyRun } from "./jobs/daily-run";
import { createAuthService } from "./services/auth-service";
import { createContributionService } from "./services/contribution-service";
import { createDeathService } from "./services/death-service";
import { createNotificationService } from "./services/notification-service";
import { createOperationsService } from "./services/operations-service";
import { createPayoutService } from "./services/payout-service";
import { createPolicyService } from "./services/policy-service";
import type { Features } from "./services/pricing";
import { createProofOfLifeService } from "./services/proof-of-life-service";
import { createPurchaseService } from "./services/purchase-service";
import { createQuoteService } from "./services/quote-service";
import { createUserAdminService } from "./services/user-admin-service";
import { supabaseAuthProvider } from "./supabase/supabase-auth-provider";
import { supabaseDocumentStorage } from "./supabase/supabase-document-storage";

/**
 * Composition root: the only place production implementations are wired together.
 * Route handlers and server actions get services from here; tests build services
 * with in-memory repositories and fakes instead.
 *
 * Environment-dependent values are read lazily (as functions), so importing this
 * module during `next build` does not require runtime secrets.
 */
const clock = () => new Date();
/** One gateway for every payment path, so its idempotency memory is shared. */
const payments = new MockPaymentGateway();
const features = (): Features => ({ incomeEscalation: env().FEATURE_INCOME_ESCALATION });

const purchase = createPurchaseService({
  uow: prismaUnitOfWork,
  clock,
  features,
  payments,
  kyc: mockKycVerifier,
  hashNin: (nin) => ninHasher(env().NIN_HASH_SECRET)(nin),
  newPolicyNumber,
});
const contributions = createContributionService({ uow: prismaUnitOfWork, clock, payments });
const payouts = createPayoutService({ uow: prismaUnitOfWork, clock, gateway: new MockPayoutGateway() });
const proofOfLife = createProofOfLifeService({ uow: prismaUnitOfWork, clock, storage: supabaseDocumentStorage });
const eventDelivery = createEventDelivery({
  uow: prismaUnitOfWork,
  clock,
  webhook: () => {
    const { CLAIMS_WEBHOOK_URL: url, ANNUITY_WEBHOOK_SECRET: secret } = env();
    return url && secret ? createHttpClaimsWebhook({ url, secret }) : null;
  },
});

export const services = {
  auth: createAuthService({ provider: supabaseAuthProvider, uow: prismaUnitOfWork }),
  userAdmin: createUserAdminService({ uow: prismaUnitOfWork }),
  quotes: createQuoteService({ uow: prismaUnitOfWork, clock, features }),
  policies: createPolicyService({ uow: prismaUnitOfWork, clock }),
  notifications: createNotificationService({ uow: prismaUnitOfWork, clock }),
  deaths: createDeathService({ uow: prismaUnitOfWork, clock }),
  operations: createOperationsService({ uow: prismaUnitOfWork }),
  purchase,
  contributions,
  payouts,
  proofOfLife,
  eventDelivery,
  claimsDirectory: createClaimsDirectory({ uow: prismaUnitOfWork }),
  dailyRun: createDailyRun({
    uow: prismaUnitOfWork,
    clock,
    contributions,
    purchase,
    payouts,
    proofOfLife,
    events: eventDelivery,
  }),
};

export { features };
