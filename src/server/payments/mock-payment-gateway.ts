import { createHash } from "node:crypto";
import { MOCK_TOKENS } from "./mock-tokens";
import type { ChargeRequest, ChargeResult, PaymentGateway } from "./payment-gateway";

/**
 * A deterministic stand-in for a real provider. Like one, it is idempotent: the same key
 * returns the stored result rather than charging again, and reusing a key for a different
 * amount is refused. `charges` records every real charge so tests can count them.
 */
export class MockPaymentGateway implements PaymentGateway {
  readonly charges: ChargeRequest[] = [];
  private readonly results = new Map<string, { request: ChargeRequest; result: ChargeResult }>();

  async charge(request: ChargeRequest): Promise<ChargeResult> {
    if (!Number.isSafeInteger(request.amountMinor) || request.amountMinor <= 0) {
      throw new Error("amount must be a positive whole number of kobo");
    }
    const previous = this.results.get(request.idempotencyKey);
    if (previous) {
      if (previous.request.amountMinor !== request.amountMinor) {
        throw new Error("idempotency key reused with a different amount");
      }
      return previous.result;
    }

    this.charges.push(request);
    const result: ChargeResult =
      request.paymentMethodToken === MOCK_TOKENS.declined
        ? { status: "declined", reason: "Insufficient funds" }
        : request.paymentMethodToken === MOCK_TOKENS.success
          ? {
              status: "succeeded",
              providerReference: `mock_${createHash("sha256").update(request.idempotencyKey).digest("hex").slice(0, 20)}`,
            }
          : { status: "declined", reason: "Unknown payment method" };
    this.results.set(request.idempotencyKey, { request, result });
    return result;
  }
}

export { MOCK_TOKENS };
