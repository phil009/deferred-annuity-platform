import "server-only";
import { z } from "zod";

/**
 * Server environment, validated once on first use.
 * Parsing is lazy so `next build` works in CI without runtime secrets;
 * a missing variable fails loudly the first time a request needs it.
 */
const booleanFlag = z
  .enum(["true", "false", "1", "0"])
  .optional()
  .transform((v) => v === "true" || v === "1");

/** A blank line in .env means "not set", not an invalid value. */
const optionalSecret = z.preprocess((v) => (v === "" ? undefined : v), z.string().min(32).optional());

export const serverEnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    APP_URL: z.url().default("http://127.0.0.1:3000"),

    DATABASE_URL: z.string().min(1),
    /** PEM certificate of the authority that signs the hosted database's certificate. */
    DATABASE_CA_CERT: z.string().optional(),

    NEXT_PUBLIC_SUPABASE_URL: z.url(),
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
    /** Service-role ("secret") key. Server only: bypasses Supabase RLS. */
    SUPABASE_SECRET_KEY: z.string().min(1),
    SUPABASE_STORAGE_BUCKET: z.string().min(1).default("documents"),

    /** Shared secret Vercel Cron sends as a Bearer token. */
    CRON_SECRET: z.string().min(32).optional(),
    /** Key for HMAC-hashing national ID numbers. */
    NIN_HASH_SECRET: z.string().min(32).optional(),

    /** Feature flag: rising (escalating) income option in quotes. */
    FEATURE_INCOME_ESCALATION: booleanFlag,

    /** The Claims System's webhook. Events wait in the outbox until this and its secret are set. */
    CLAIMS_WEBHOOK_URL: z.preprocess((v) => (v === "" ? undefined : v), z.url().optional()),
    /** Signs the events we send. The same value is set in the Claims System. */
    ANNUITY_WEBHOOK_SECRET: optionalSecret,
    /** The Claims System sends it to read the names on a policy. Must differ from the webhook secret. */
    CLAIMS_API_SECRET: optionalSecret,
  })
  .refine((e) => !e.CLAIMS_API_SECRET || e.CLAIMS_API_SECRET !== e.ANNUITY_WEBHOOK_SECRET, {
    path: ["CLAIMS_API_SECRET"],
    message: "must differ from ANNUITY_WEBHOOK_SECRET",
  });

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cached: ServerEnv | undefined;

export function env(): ServerEnv {
  if (!cached) {
    const parsed = serverEnvSchema.safeParse(process.env);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`);
      throw new Error(`Invalid server environment:\n${issues.join("\n")}`);
    }
    cached = parsed.data;
  }
  return cached;
}
