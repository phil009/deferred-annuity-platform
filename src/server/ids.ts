import { randomInt } from "node:crypto";

// Crockford base32 without I, L, O, U: no letters that read as digits or spell words.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A customer-facing policy number such as "LCA-7K3M-Q9PX". Random, so it reveals nothing about volumes. */
export function newPolicyNumber(): string {
  const chars = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]);
  return `LCA-${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
}
