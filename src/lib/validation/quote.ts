import { z } from "zod";
import { isValidIsoDate } from "@/domain/calendar";
import { parseNairaToKobo } from "@/domain/money";

/**
 * Form schemas for the quote and application forms. They turn what a person types into
 * typed domain input (kobo, ISO dates, basis points). Product rules such as age limits are
 * not repeated here: the calculation engine owns them and reports them per field.
 */

const nairaAmount = z
  .string()
  .trim()
  .transform((value, ctx) => {
    if (value === "") return 0;
    const kobo = parseNairaToKobo(value);
    if (kobo === null) {
      ctx.addIssue({ code: "custom", message: "Enter an amount in naira, such as 50,000." });
      return z.NEVER;
    }
    return kobo;
  });

/** <input type="month"> gives "YYYY-MM"; income starts on the first of that month. */
const payoutStartMonth = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose the month your income starts.")
  .transform((month) => `${month}-01`);

const escalation = z
  .enum(["0", "300", "500"], "Choose a yearly increase.")
  .default("0")
  .transform((v) => Number(v));

export const illustrationSchema = z.object({
  age: z.coerce
    .number("Enter your age.")
    .int("Enter your age in whole years.")
    .min(18, "You must be at least 18.")
    .max(75, "This plan is available up to age 75."),
  lumpSum: nairaAmount,
  monthlyContribution: nairaAmount,
  payoutStartMonth,
  incomeEscalationBps: escalation,
});

export type IllustrationForm = z.infer<typeof illustrationSchema>;

export const NIGERIAN_STATES = [
  "Abia", "Adamawa", "Akwa Ibom", "Anambra", "Bauchi", "Bayelsa", "Benue", "Borno", "Cross River", "Delta",
  "Ebonyi", "Edo", "Ekiti", "Enugu", "FCT", "Gombe", "Imo", "Jigawa", "Kaduna", "Kano", "Katsina", "Kebbi",
  "Kogi", "Kwara", "Lagos", "Nasarawa", "Niger", "Ogun", "Ondo", "Osun", "Oyo", "Plateau", "Rivers", "Sokoto",
  "Taraba", "Yobe", "Zamfara",
] as const; // prettier-ignore

export const RELATIONSHIPS = ["Spouse", "Child", "Parent", "Sibling", "Other"] as const;

const personName = z
  .string()
  .trim()
  .min(2, "Enter a full name.")
  .max(100, "Use at most 100 characters.")
  .regex(/^[\p{L}][\p{L}' .-]*$/u, "Use letters, spaces, hyphens and apostrophes only.");

/** Nigerian mobile numbers: 080…, 081…, 070…, 090…, 091… or the +234 form. */
const nigerianPhone = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, ""))
  .pipe(z.string().regex(/^(?:\+234|0)[789][01]\d{8}$/, "Enter a Nigerian mobile number, such as 08031234567."));

const optionalPhone = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, ""))
  .pipe(
    z.union([
      z.literal(""),
      z.string().regex(/^(?:\+234|0)[789][01]\d{8}$/, "Enter a Nigerian mobile number, such as 08031234567."),
    ]),
  )
  .transform((v) => (v === "" ? null : v));

const sharePercent = z.coerce
  .number("Enter a share.")
  .int("Use a whole percentage.")
  .min(1, "Each share must be at least 1%.")
  .max(100, "A share cannot exceed 100%.");

export const kycSchema = z.object({
  fullName: personName,
  dateOfBirth: z.string().refine(isValidIsoDate, "Enter your date of birth."),
  phone: nigerianPhone,
  addressLine: z.string().trim().min(5, "Enter your street address.").max(200),
  city: z.string().trim().min(2, "Enter your city or town.").max(80),
  state: z.enum(NIGERIAN_STATES, "Choose your state."),
  nin: z
    .string()
    .trim()
    .regex(/^\d{11}$/, "Your NIN is 11 digits."),
});

export type KycForm = z.infer<typeof kycSchema>;

export const applicationSchema = z
  .object({
    lumpSum: nairaAmount,
    monthlyContribution: nairaAmount,
    payoutStartMonth,
    incomeEscalationBps: escalation,
    contributionDay: z.coerce
      .number("Choose a collection day.")
      .int()
      .min(1, "Choose a day from 1 to 28.")
      .max(28, "Choose a day from 1 to 28."),
    beneficiary1Name: personName,
    beneficiary1Relationship: z.enum(RELATIONSHIPS, "Choose a relationship."),
    beneficiary1Phone: optionalPhone,
    beneficiary1Share: sharePercent,
    beneficiary2Name: z.string().trim().default(""),
    beneficiary2Relationship: z.string().default(""),
    beneficiary2Phone: z.string().default(""),
    beneficiary2Share: z.string().default(""),
    declaration: z.literal("on", "Confirm the declaration to continue."),
  })
  .transform((form, ctx) => {
    const beneficiaries = [
      {
        fullName: form.beneficiary1Name,
        relationship: form.beneficiary1Relationship,
        phone: form.beneficiary1Phone,
        shareBps: form.beneficiary1Share * 100,
      },
    ];

    const second = [
      form.beneficiary2Name,
      form.beneficiary2Relationship,
      form.beneficiary2Phone,
      form.beneficiary2Share,
    ];
    if (second.some((v) => v.trim() !== "")) {
      const parsed = z
        .object({
          name: personName,
          relationship: z.enum(RELATIONSHIPS, "Choose a relationship."),
          phone: optionalPhone,
          share: sharePercent,
        })
        .safeParse({
          name: form.beneficiary2Name,
          relationship: form.beneficiary2Relationship,
          phone: form.beneficiary2Phone,
          share: form.beneficiary2Share,
        });
      if (!parsed.success) {
        const field = { name: "Name", relationship: "Relationship", phone: "Phone", share: "Share" } as const;
        for (const issue of parsed.error.issues) {
          const key = issue.path[0] as keyof typeof field;
          ctx.addIssue({ code: "custom", path: [`beneficiary2${field[key]}`], message: issue.message });
        }
        return z.NEVER;
      }
      beneficiaries.push({
        fullName: parsed.data.name,
        relationship: parsed.data.relationship,
        phone: parsed.data.phone,
        shareBps: parsed.data.share * 100,
      });
    }

    const total = beneficiaries.reduce((sum, b) => sum + b.shareBps, 0);
    if (total !== 10_000) {
      ctx.addIssue({ code: "custom", path: ["beneficiary1Share"], message: "Beneficiary shares must add up to 100%." });
      return z.NEVER;
    }

    return {
      plan: {
        lumpSumMinor: form.lumpSum,
        monthlyContributionMinor: form.monthlyContribution,
        payoutStartDate: form.payoutStartMonth,
        incomeEscalationBps: form.incomeEscalationBps,
        contributionDay: form.contributionDay,
      },
      beneficiaries,
    };
  });

export type ApplicationForm = z.infer<typeof applicationSchema>;
