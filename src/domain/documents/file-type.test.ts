import { describe, expect, it } from "vitest";
import { sniffMimeType } from "./file-type";

const bytes = (...values: number[]) => new Uint8Array([...values, 0, 0, 0, 0, 0, 0, 0, 0]);
const text = (s: string) => new TextEncoder().encode(s);

describe("sniffMimeType", () => {
  it("recognises the allowed types by their first bytes", () => {
    expect(sniffMimeType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("image/png");
    expect(sniffMimeType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffMimeType(text("%PDF-1.7\n..."))).toBe("application/pdf");
  });

  it("rejects anything else, whatever the file is called", () => {
    expect(sniffMimeType(text("<script>alert(1)</script>"))).toBeNull();
    expect(sniffMimeType(text("<svg onload=alert(1)>"))).toBeNull();
    expect(sniffMimeType(text("MZ executable"))).toBeNull();
    expect(sniffMimeType(new Uint8Array())).toBeNull();
    expect(sniffMimeType(new Uint8Array([0xff, 0xd8]))).toBeNull(); // too short to tell
  });
});
