import type { Kobo } from "@/domain/money";

/**
 * The boundary to a payment provider (in production, e.g. a card or direct-debit processor).
 *
 * Card details never reach this application: the customer pays on the provider's hosted
 * checkout and we receive an opaque payment-method token, which keeps the platform out of
 * PCI-DSS card-data scope.
 *
 * `idempotencyKey` is required. The provider must treat a repeated key as the same charge,
 * so a retry after a timeout can never take the money twice.
 */
export interface ChargeRequest {
  idempotencyKey: string;
  amountMinor: Kobo;
  currency: "NGN";
  /** Opaque token from the hosted checkout. */
  paymentMethodToken: string;
  description: string;
}

export type ChargeResult = { status: "succeeded"; providerReference: string } | { status: "declined"; reason: string };

export interface PaymentGateway {
  charge(request: ChargeRequest): Promise<ChargeResult>;
}
