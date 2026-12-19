/**
 * The evidence bucket on a real Supabase: files are private, and only a signed URL opens them.
 * Skipped where only Postgres is available.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { supabaseDocumentStorage } from "@/server/supabase/supabase-document-storage";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

describe.runIf(Boolean(supabaseUrl))("document storage", () => {
  const key = `it/${randomUUID()}.png`;
  const object = (kind: string) =>
    `${supabaseUrl}/storage/v1/object/${kind}${process.env.SUPABASE_STORAGE_BUCKET}/${key}`;

  beforeAll(() => supabaseDocumentStorage.put(key, PNG, "image/png"));
  afterAll(() => supabaseDocumentStorage.remove(key));

  it("serves a file through a signed URL", async () => {
    const res = await fetch(await supabaseDocumentStorage.signedUrl(key, 60));
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
  });

  it("refuses a signed URL that has expired", async () => {
    const url = await supabaseDocumentStorage.signedUrl(key, 1);
    await new Promise((r) => setTimeout(r, 2_500));
    expect((await fetch(url)).ok).toBe(false);
  });

  it("refuses anyone without one, even with the publishable key", async () => {
    expect((await fetch(object("public/"))).ok).toBe(false);
    const apikey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
    expect((await fetch(object(""), { headers: { apikey } })).ok).toBe(false);
  });

  it("never overwrites evidence, and takes only the allowed file types", async () => {
    await expect(supabaseDocumentStorage.put(key, PNG, "image/png")).rejects.toThrow(/upload failed/);
    // @ts-expect-error -- the type forbids it; this checks that the bucket does too.
    await expect(supabaseDocumentStorage.put(`it/${randomUUID()}.html`, PNG, "text/html")).rejects.toThrow(
      /upload failed/,
    );
  });
});
