import type { AllowedMimeType } from "@/domain/documents/file-type";

/** Private file storage. Files are never public: reading one takes a short-lived signed URL. */
export interface DocumentStorage {
  put(key: string, bytes: Uint8Array, mimeType: AllowedMimeType): Promise<void>;
  remove(key: string): Promise<void>;
  signedUrl(key: string, expiresInSeconds: number): Promise<string>;
}

/** For unit tests. */
export class InMemoryDocumentStorage implements DocumentStorage {
  readonly files = new Map<string, { bytes: Uint8Array; mimeType: AllowedMimeType }>();

  async put(key: string, bytes: Uint8Array, mimeType: AllowedMimeType) {
    if (this.files.has(key)) throw new Error("file already exists");
    this.files.set(key, { bytes, mimeType });
  }
  async remove(key: string) {
    this.files.delete(key);
  }
  async signedUrl(key: string, expiresInSeconds: number) {
    if (!this.files.has(key)) throw new Error("file not found");
    return `https://storage.example/${key}?expires=${expiresInSeconds}`;
  }
}
