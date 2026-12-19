import { createHash } from "node:crypto";
import { MOCK_PAYOUT_ACCOUNTS } from "./mock-tokens";
import type { PayoutGateway, PayoutRequest, PayoutResult } from "./payout-gateway";

/**
 * A deterministic stand-in for a bank-transfer provider, idempotent like a real one: a
 * repeated key returns the first result and moves no more money. `transfers` records every
 * transfer that really happened, so tests can count them.
 */
export class MockPayoutGateway implements PayoutGateway {
  readonly transfers: PayoutRequest[] = [];
  private readonly results = new Map<string, { request: PayoutRequest; result: PayoutResult }>();

  async send(request: PayoutRequest): Promise<PayoutResult> {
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
    let result: PayoutResult;
    if (request.payoutAccountToken === MOCK_PAYOUT_ACCOUNTS.valid) {
      const hash = createHash("sha256").update(request.idempotencyKey).digest("hex");
      result = { status: "succeeded", providerReference: `mock_transfer_${hash.slice(0, 20)}` };
      this.transfers.push(request);
    } else {
      result = { status: "failed", reason: "Account closed" };
    }
    this.results.set(request.idempotencyKey, { request, result });
    return result;
  }
}

export { MOCK_PAYOUT_ACCOUNTS };
