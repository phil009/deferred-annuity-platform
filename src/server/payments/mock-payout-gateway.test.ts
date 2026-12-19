import { describe, expect, it } from "vitest";
import { MOCK_PAYOUT_ACCOUNTS, MockPayoutGateway } from "./mock-payout-gateway";

const request = {
  idempotencyKey: "payout:p1:2027-01:attempt-1",
  amountMinor: 100_000,
  currency: "NGN" as const,
  payoutAccountToken: MOCK_PAYOUT_ACCOUNTS.valid,
  description: "test",
};

describe("MockPayoutGateway", () => {
  it("moves money once per idempotency key and replays the result", async () => {
    const gateway = new MockPayoutGateway();
    const first = await gateway.send(request);
    expect(await gateway.send(request)).toEqual(first);
    expect(first.status).toBe("succeeded");
    expect(gateway.transfers).toHaveLength(1);
  });

  it("refuses to reuse a key for a different amount", async () => {
    const gateway = new MockPayoutGateway();
    await gateway.send(request);
    await expect(gateway.send({ ...request, amountMinor: 1 })).rejects.toThrow(/different amount/);
  });

  it("fails without moving money when the account is closed", async () => {
    const gateway = new MockPayoutGateway();
    const result = await gateway.send({ ...request, payoutAccountToken: MOCK_PAYOUT_ACCOUNTS.closed });
    expect(result).toEqual({ status: "failed", reason: "Account closed" });
    expect(gateway.transfers).toHaveLength(0);
  });
});
