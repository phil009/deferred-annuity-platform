import type { Kobo } from "@/domain/money";

/**
 * The boundary for money going out: a bank-transfer provider. Separate from PaymentGateway
 * (money coming in), because they are different products with different risks, and a
 * service that only collects should not be handed something that can pay.
 *
 * As with charges, a repeated `idempotencyKey` must be treated as the same transfer.
 */
export interface PayoutRequest {
  idempotencyKey: string;
  amountMinor: Kobo;
  currency: "NGN";
  /** Opaque token for the customer's bank account. We never hold the account number. */
  payoutAccountToken: string;
  description: string;
}

/** `failed` is definite: no money moved. If the outcome is unknown, the gateway throws instead. */
export type PayoutResult = { status: "succeeded"; providerReference: string } | { status: "failed"; reason: string };

export interface PayoutGateway {
  send(request: PayoutRequest): Promise<PayoutResult>;
}
