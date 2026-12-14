import { describe, expect, it } from "vitest";
import { MOCK_TOKENS, MockPaymentGateway } from "./mock-payment-gateway";

const request = {
  idempotencyKey: "payment:p1:initial:1",
  amountMinor: 10_000,
  currency: "NGN" as const,
  paymentMethodToken: MOCK_TOKENS.success,
  description: "test",
};

describe("MockPaymentGateway", () => {
  it("charges once per idempotency key and replays the result", async () => {
    const gateway = new MockPaymentGateway();
    const first = await gateway.charge(request);
    const again = await gateway.charge(request);
    expect(first.status).toBe("succeeded");
    expect(again).toEqual(first);
    expect(gateway.charges).toHaveLength(1);
  });

  it("refuses to reuse a key for a different amount", async () => {
    const gateway = new MockPaymentGateway();
    await gateway.charge(request);
    await expect(gateway.charge({ ...request, amountMinor: 20_000 })).rejects.toThrow(/different amount/);
  });

  it("declines the test decline token", async () => {
    const result = await new MockPaymentGateway().charge({ ...request, paymentMethodToken: MOCK_TOKENS.declined });
    expect(result).toEqual({ status: "declined", reason: "Insufficient funds" });
  });

  it("rejects non-positive or fractional amounts", async () => {
    const gateway = new MockPaymentGateway();
    await expect(gateway.charge({ ...request, amountMinor: 0 })).rejects.toThrow();
    await expect(gateway.charge({ ...request, idempotencyKey: "k2", amountMinor: 1.5 })).rejects.toThrow();
  });
});
