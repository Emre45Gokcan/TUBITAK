import { describe, expect, it } from "vitest";
import { formatBytes, sniffImageType } from "./image-format";

const bytes = (...values: (number | string)[]) =>
  new Uint8Array(values.flatMap((v) => (typeof v === "string" ? [...v].map((c) => c.charCodeAt(0)) : [v])));

describe("sniffImageType", () => {
  it("recognises JPEG, PNG and WebP by their bytes", () => {
    expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0))).toBe("image/jpeg");
    expect(sniffImageType(bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe("image/png");
    expect(sniffImageType(bytes("RIFF", 1, 2, 3, 4, "WEBPVP8 "))).toBe("image/webp");
  });

  it("rejects other formats and look-alikes, whatever the file is called", () => {
    expect(sniffImageType(bytes("GIF89a"))).toBeNull();
    expect(sniffImageType(bytes("<svg xmlns="))).toBeNull();
    expect(sniffImageType(bytes("%PDF-1.7"))).toBeNull();
    expect(sniffImageType(bytes(0, 0, 0, 0x18, "ftypheic"))).toBeNull(); // HEIC
    expect(sniffImageType(bytes("RIFF", 1, 2, 3, 4, "WAVEfmt "))).toBeNull(); // audio in a RIFF container
    expect(sniffImageType(bytes(0xff, 0xd8))).toBeNull(); // too short
    expect(sniffImageType(new Uint8Array())).toBeNull();
  });
});

describe("formatBytes", () => {
  it("uses Turkish decimal commas", () => {
    expect(formatBytes(900)).toBe("900 B");
    expect(formatBytes(150 * 1024)).toBe("150 KB");
    expect(formatBytes(1.5 * 1024 * 1024)).toBe("1,5 MB");
  });
});
