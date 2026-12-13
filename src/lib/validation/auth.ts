import { z } from "zod";
import { ROLES } from "@/domain/auth/permissions";

const email = z
  .email("Enter a valid email address.")
  .max(254)
  .transform((e) => e.trim().toLowerCase());

/** Mirrors the Supabase Auth password policy in supabase/config.jsonc. */
export const passwordSchema = z
  .string()
  .min(10, "Use at least 10 characters.")
  .max(72, "Use at most 72 characters.")
  .regex(/[a-z]/, "Include a lower-case letter.")
  .regex(/[A-Z]/, "Include an upper-case letter.")
  .regex(/[0-9]/, "Include a number.");

export const signUpSchema = z
  .object({
    email,
    password: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match.",
  });

export const signInSchema = z.object({
  email,
  password: z.string().min(1, "Enter your password.").max(72),
  next: z.string().optional(),
});

export const changeRoleSchema = z.object({
  userId: z.uuid(),
  role: z.enum(ROLES),
});
