/**
 * Contract tests: events and lookup answers built by our real code, checked with the validators
 * the Claims System runs (copied into ./fixtures). A mismatch here would otherwise only show up
 * as a 422 in the demo.
 */
import { existsSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { at, Harness, officer } from "../../../../tests/support/service-harness";
import { toClaimsEvent } from "./contract";
import { detailsSchema } from "./fixtures/claims-details-schema";
import { annuityEventSchema } from "./fixtures/claims-event-schema";
import { claimRaised, paymentSettled, policyDetails } from "./fixtures/claims-examples";
import { createClaimsDirectory } from "./policy-directory";

let h: Harness;
beforeEach(() => {
  h = new Harness();
});

const sent = (type: "ClaimRaised" | "PaymentSettledAfterTermination") => h.events(type).map(toClaimsEvent);
const keys = (o: object) => Object.keys(o).sort();

/** Runs the schema and returns its complaints, so a failure says which field is wrong. */
function issues(event: unknown) {
  const result = annuityEventSchema.safeParse(event);
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
}

describe("events we send pass the Claims System's validation", () => {
  it("ClaimRaised while saving", async () => {
    const { policyId } = await h.buy({ monthlyMinor: 50_000_00 });
    await h.runDaily("2027-01-05");
    h.now = at("2027-02-01");
    await h.reportDeath(officer, policyId, "2027-01-20");

    const [event] = sent("ClaimRaised");
    expect(issues(event)).toEqual([]);
    expect(event.payload).toMatchObject({ phase: "SAVING" });
  });

  it("ClaimRaised while receiving income", async () => {
    const { policyId } = await h.buy();
    await h.runDaily("2028-01-01");
    await h.runDaily("2028-02-01");
    h.now = at("2028-02-12");
    await h.reportDeath(officer, policyId, "2028-02-10");

    const [event] = sent("ClaimRaised");
    expect(issues(event)).toEqual([]);
    expect(event.payload).toMatchObject({ phase: "INCOME", fundValueMinor: null });
  });

  it("PaymentSettledAfterTermination for a payout that was in flight", async () => {
    const { policyId } = await h.buy();
    await h.runDaily("2028-01-01");
    h.payoutGateway = {
      send: async (request) => {
        await h.reportDeath(officer, policyId, "2028-01-15");
        return h.bank.send(request);
      },
    };
    await h.runDaily("2028-02-01");

    const [raised] = sent("ClaimRaised");
    const settled = sent("PaymentSettledAfterTermination");
    expect(raised.payload).toMatchObject({ paymentsInFlight: 1 });
    // Claims can only approve once every payment in flight has been settled.
    expect(settled).toHaveLength(1);
    expect(issues(settled[0])).toEqual([]);
  });

  it("PaymentSettledAfterTermination for a contribution that was in flight", async () => {
    const { policyId } = await h.buy({ monthlyMinor: 50_000_00 });
    h.paymentGateway = {
      charge: async (request) => {
        await h.charges.charge(request);
        throw new Error("timeout");
      },
    };
    await h.runDaily("2027-01-05");
    await h.reportDeath(officer, policyId, "2027-01-04");
    h.paymentGateway = h.charges;
    await h.runDaily("2027-01-06");

    const settled = sent("PaymentSettledAfterTermination");
    expect(settled).toHaveLength(1);
    expect(issues(settled[0])).toEqual([]);
  });

  it("uses exactly the fields of the Claims System's examples, with nothing extra", async () => {
    const { policyId } = await h.buy();
    h.now = at("2027-02-01");
    await h.reportDeath(officer, policyId, "2027-01-20");
    const [event] = sent("ClaimRaised");
    const example = claimRaised();

    expect(keys(event)).toEqual(keys(example));
    expect(keys(event.payload)).toEqual(keys(example.payload));
    expect(keys(paymentSettled())).toEqual(keys(event));
    // Claims drops unknown fields, so an extra one would pass validation unnoticed. It could be a name.
    const ours = event.payload.beneficiaries as object[];
    const theirs = example.payload.beneficiaries as object[];
    expect(ours.map(keys)).toEqual(ours.map(() => keys(theirs[0])));
  });
});

describe("the policy lookup", () => {
  it("answers in the shape the Claims System checks, with the ids from ClaimRaised", async () => {
    const { policyId } = await h.buy();
    h.now = at("2027-02-01");
    await h.reportDeath(officer, policyId, "2027-01-20");
    const [event] = sent("ClaimRaised");

    const details = await createClaimsDirectory({ uow: h.uow }).policyDetails(policyId);
    expect(detailsSchema.safeParse(details).success).toBe(true);
    expect(keys(details!)).toEqual(keys(policyDetails));
    expect(details!.policyId).toBe(event.policyId);
    expect(details!.policyholder.id).toBe(event.payload.customerId);
    expect(details!.beneficiaries.map((b) => b.id)).toEqual(
      (event.payload.beneficiaries as { id: string }[]).map((b) => b.id),
    );
  });
});

// The copies in ./fixtures must match what the Claims System actually runs. Its repository is
// not available in CI, so this only checks when it sits next to this one.
const claimsRepo = new URL("../../../../../claims-processing-system/", import.meta.url);
const copies = [
  ["fixtures/claims-event-schema.ts", "src/server/annuity/events.ts"],
  ["fixtures/claims-examples.ts", "tests/fixtures/annuity-events.ts"],
] as const;

describe.runIf(existsSync(claimsRepo))("the copied Claims files", () => {
  const body = (text: string) =>
    text
      .replace(/\r\n/g, "\n")
      .split("\n")
      .filter((line) => !line.startsWith("//"))
      .join("\n")
      .trim();

  it.each(copies)("%s matches the Claims System's %s", (copy, original) => {
    const ours = readFileSync(new URL(copy, import.meta.url), "utf8");
    const theirs = readFileSync(new URL(original, claimsRepo), "utf8");
    expect(body(ours)).toBe(body(theirs));
  });
});
