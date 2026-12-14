import { createHmac } from "node:crypto";
import type { IsoDate } from "@/domain/calendar";

/**
 * Identity check against a national ID provider (in Nigeria, NIN verification through a
 * licensed provider). The mock below accepts any well-formed NIN except a reserved test range.
 */
export interface KycVerifier {
  verify(input: {
    nin: string;
    fullName: string;
    dateOfBirth: IsoDate;
  }): Promise<{ status: "VERIFIED" } | { status: "REJECTED"; reason: string }>;
}

/** NINs starting 00000 are the mock's "identity does not match" test range. */
export const mockKycVerifier: KycVerifier = {
  async verify({ nin }) {
    if (!/^\d{11}$/.test(nin)) return { status: "REJECTED", reason: "Malformed NIN" };
    if (nin.startsWith("00000")) return { status: "REJECTED", reason: "Identity details do not match" };
    return { status: "VERIFIED" };
  },
};

/**
 * Keyed hash of a NIN. Detects one person opening several customer profiles without storing
 * the NIN: a plain SHA-256 could be reversed by hashing all 10^11 possible NINs, an HMAC cannot
 * without the server-side key.
 */
export function ninHasher(secret: string | undefined): (nin: string) => string {
  return (nin) => {
    if (!secret) throw new Error("NIN_HASH_SECRET is not configured");
    return createHmac("sha256", secret).update(nin).digest("hex");
  };
}
