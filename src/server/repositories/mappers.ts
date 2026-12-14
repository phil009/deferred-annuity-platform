import type { Kobo } from "@/domain/money";

/** BIGINT (Prisma bigint) → domain kobo. Fails loudly rather than silently losing precision. */
export function toKobo(value: bigint): Kobo {
  if (value < BigInt(0) || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError(`amount ${value} is outside the safe range`);
  }
  return Number(value);
}

export function fromKobo(value: Kobo): bigint {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`invalid kobo amount ${value}`);
  return BigInt(value);
}
