import "server-only";
import type { DocumentStorage } from "../documents/document-storage";
import { env } from "../env";
import { supabaseAdmin } from "./admin-client";

const bucket = () => supabaseAdmin().storage.from(env().SUPABASE_STORAGE_BUCKET);

/** The private Supabase Storage bucket, reached only from the server with the secret key. */
export const supabaseDocumentStorage: DocumentStorage = {
  async put(key, bytes, mimeType) {
    // `upsert: false`: evidence, once stored, is never overwritten.
    const { error } = await bucket().upload(key, bytes, { contentType: mimeType, upsert: false });
    if (error) throw new Error(`storage upload failed: ${error.message}`);
  },
  async remove(key) {
    const { error } = await bucket().remove([key]);
    if (error) throw new Error(`storage remove failed: ${error.message}`);
  },
  async signedUrl(key, expiresInSeconds) {
    const { data, error } = await bucket().createSignedUrl(key, expiresInSeconds);
    if (error) throw new Error(`storage signing failed: ${error.message}`);
    return data.signedUrl;
  },
};
