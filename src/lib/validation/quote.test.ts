import { describe, expect, it } from "vitest";
import { z } from "zod";
import { applicationSchema, illustrationSchema, kycSchema } from "./quote";

const errors = (r: { success: boolean; error?: z.ZodError }) => (r.success ? {} : z.flattenError(r.error!).fieldErrors);

describe("illustrationSchema", () => {
  it("turns typed naira and a month into kobo and a first-of-month date", () => {
    const r = illustrationSchema.parse({
      age: "45",
      lumpSum: "5,000,000",
      monthlyContribution: "",
      payoutStartMonth: "2046-06",
    });
    expect(r).toEqual({
      age: 45,
      lumpSum: 5_000_000_00,
      monthlyContribution: 0,
      payoutStartMonth: "2046-06-01",
      incomeEscalationBps: 0,
    });
  });

  it("explains bad input per field", () => {
    const r = illustrationSchema.safeParse({
      age: "12",
      lumpSum: "lots",
      monthlyContribution: "1",
      payoutStartMonth: "2046-13",
    });
    expect(Object.keys(errors(r)).sort()).toEqual(["age", "lumpSum", "payoutStartMonth"]);
  });

  it("only accepts the offered escalation rates", () => {
    const r = illustrationSchema.safeParse({
      age: "45",
      lumpSum: "1",
      monthlyContribution: "",
      payoutStartMonth: "2046-06",
      incomeEscalationBps: "250",
    });
    expect(errors(r)).toHaveProperty("incomeEscalationBps");
  });
});

const validApplication = {
  lumpSum: "2,000,000",
  monthlyContribution: "25000",
  payoutStartMonth: "2046-01",
  contributionDay: "5",
  beneficiary1Name: "Chidi Nwosu",
  beneficiary1Relationship: "Spouse",
  beneficiary1Phone: "",
  beneficiary1Share: "60",
  beneficiary2Name: "Ifeoma Nwosu",
  beneficiary2Relationship: "Child",
  beneficiary2Phone: "0803 123 4567",
  beneficiary2Share: "40",
  declaration: "on",
};

describe("applicationSchema", () => {
  it("builds the plan and beneficiaries in domain units", () => {
    const r = applicationSchema.parse(validApplication);
    expect(r.plan).toEqual({
      lumpSumMinor: 2_000_000_00,
      monthlyContributionMinor: 25_000_00,
      payoutStartDate: "2046-01-01",
      incomeEscalationBps: 0,
      contributionDay: 5,
    });
    expect(r.beneficiaries).toEqual([
      { fullName: "Chidi Nwosu", relationship: "Spouse", phone: null, shareBps: 6_000 },
      { fullName: "Ifeoma Nwosu", relationship: "Child", phone: "08031234567", shareBps: 4_000 },
    ]);
  });

  it("allows a single beneficiary", () => {
    const r = applicationSchema.parse({
      ...validApplication,
      beneficiary1Share: "100",
      beneficiary2Name: "",
      beneficiary2Relationship: "",
      beneficiary2Phone: "",
      beneficiary2Share: "",
    });
    expect(r.beneficiaries).toHaveLength(1);
  });

  it("requires shares to add up to 100%", () => {
    expect(errors(applicationSchema.safeParse({ ...validApplication, beneficiary2Share: "30" }))).toHaveProperty(
      "beneficiary1Share",
    );
  });

  it("reports a half-filled second beneficiary against its own fields", () => {
    const e = errors(applicationSchema.safeParse({ ...validApplication, beneficiary2Relationship: "" }));
    expect(e).toHaveProperty("beneficiary2Relationship");
  });

  it("requires the declaration and a collection day of 1–28", () => {
    const e = errors(
      applicationSchema.safeParse({ ...validApplication, declaration: undefined, contributionDay: "31" }),
    );
    expect(Object.keys(e).sort()).toEqual(["contributionDay", "declaration"]);
  });
});

describe("kycSchema", () => {
  const kyc = {
    fullName: "Adaeze Nwosu",
    dateOfBirth: "1980-03-15",
    phone: "+234 803 123 4567",
    addressLine: "12 Admiralty Way",
    city: "Lekki",
    state: "Lagos",
    nin: "12345678901",
  };

  it("accepts and normalises valid details", () => {
    expect(kycSchema.parse(kyc).phone).toBe("+2348031234567");
  });

  it.each([
    ["nin", "1234"],
    ["phone", "12345"],
    ["state", "Atlantis"],
    ["dateOfBirth", "1980-02-30"],
    ["fullName", "<script>"],
  ])("rejects a bad %s", (field, value) => {
    expect(errors(kycSchema.safeParse({ ...kyc, [field]: value }))).toHaveProperty(field);
  });
});
