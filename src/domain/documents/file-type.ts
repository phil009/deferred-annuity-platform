export const ALLOWED_MIME_TYPES = ["image/png", "image/jpeg", "application/pdf"] as const;
export type AllowedMimeType = (typeof ALLOWED_MIME_TYPES)[number];

/** Below Vercel's 4.5 MB request limit, leaving room for the rest of the form. */
export const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;

export const FILE_EXTENSIONS: Record<AllowedMimeType, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "application/pdf": "pdf",
};

const SIGNATURES: { type: AllowedMimeType; bytes: number[] }[] = [
  { type: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { type: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
  { type: "application/pdf", bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] }, // "%PDF-"
];

/**
 * The type of a file from its own first bytes. The name and Content-Type an upload arrives
 * with are chosen by the sender, so they prove nothing: an HTML page can be called selfie.png.
 */
export function sniffMimeType(file: Uint8Array): AllowedMimeType | null {
  const match = SIGNATURES.find(({ bytes }) => file.length >= bytes.length && bytes.every((b, i) => file[i] === b));
  return match?.type ?? null;
}
