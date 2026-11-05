import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { COMPANION_IMAGE_MAX_EDGE, COMPANION_MAX_IMAGE_BYTES } from "@/lib/companion-config";
import { RobotApiError } from "@/server/robot/errors";
import { processImageUpload } from "./process";
import { EXIF_MARKER, syntheticImage } from "./test-images";

async function rejection(bytes: Uint8Array) {
  const error = await processImageUpload(bytes).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(RobotApiError);
  return error as RobotApiError;
}

describe("processImageUpload", () => {
  it.each(["jpeg", "png", "webp"] as const)("accepts %s and stores a clean JPEG", async (format) => {
    const input = await syntheticImage(format, { exif: true });
    expect((await sharp(input).metadata()).exif).toBeDefined();

    const out = await processImageUpload(new Uint8Array(input));
    expect(out).toMatchObject({ contentType: "image/jpeg", width: 320, height: 200 });
    const meta = await sharp(out.data).metadata();
    expect(meta.format).toBe("jpeg");
    // No EXIF (camera, GPS), XMP, IPTC or ICC left, and the marker text is nowhere in the file.
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    expect(meta.iptc).toBeUndefined();
    expect(meta.icc).toBeUndefined();
    expect(Buffer.from(out.data).includes(Buffer.from(EXIF_MARKER))).toBe(false);
  });

  it("the synthetic input really carries a GPS block (so the test above means something)", async () => {
    const exif = (await sharp(await syntheticImage("jpeg", { exif: true })).metadata()).exif!;
    // GPS IFD pointer tag 0x8825, in either byte order.
    expect(exif.includes(Buffer.from([0x88, 0x25])) || exif.includes(Buffer.from([0x25, 0x88]))).toBe(true);
  });

  it("applies the camera rotation, then drops the orientation tag", async () => {
    const out = await processImageUpload(new Uint8Array(await syntheticImage("jpeg", { orientation: 6 })));
    expect([out.width, out.height]).toEqual([200, 320]);
    expect((await sharp(out.data).metadata()).orientation).toBeUndefined();
  });

  it("scales large pictures down to the maximum edge and never up", async () => {
    const big = await processImageUpload(new Uint8Array(await syntheticImage("png", { width: 3000, height: 1000 })));
    expect(big.width).toBe(COMPANION_IMAGE_MAX_EDGE);
    expect(big.height).toBe(Math.round((1000 * COMPANION_IMAGE_MAX_EDGE) / 3000));
    const small = await processImageUpload(new Uint8Array(await syntheticImage("png", { width: 100, height: 60 })));
    expect([small.width, small.height]).toEqual([100, 60]);
  });

  it("puts transparent areas on white", async () => {
    const clear = await sharp({ create: { width: 40, height: 40, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .png()
      .toBuffer();
    const out = await processImageUpload(new Uint8Array(clear));
    const { data } = await sharp(out.data).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(245);
  });

  it("rejects other formats and files that only pretend to be images", async () => {
    const gif = await sharp({ create: { width: 20, height: 20, channels: 3, background: "#000" } }).gif().toBuffer();
    expect((await rejection(new Uint8Array(gif))).code).toBe("INVALID_IMAGE");
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
    expect((await rejection(new Uint8Array(svg))).code).toBe("INVALID_IMAGE");
    const text = Buffer.from("bu bir fotoğraf değil");
    expect((await rejection(new Uint8Array(text))).status).toBe(400);
    expect((await rejection(new Uint8Array())).code).toBe("INVALID_IMAGE");
  });

  it("rejects damaged files: a valid header with garbage, and a truncated JPEG", async () => {
    const garbage = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 7)]);
    expect((await rejection(new Uint8Array(garbage))).code).toBe("INVALID_IMAGE");
    const noisy = await sharp({
      create: { width: 300, height: 300, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 40 } },
    })
      .jpeg()
      .toBuffer();
    expect((await rejection(new Uint8Array(noisy.subarray(0, Math.floor(noisy.length * 0.6))))).code).toBe("INVALID_IMAGE");
  });

  it("rejects a PNG whose header says JPEG content (type mismatch)", async () => {
    const png = await syntheticImage("png");
    const disguised = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), png]);
    expect((await rejection(new Uint8Array(disguised))).code).toBe("INVALID_IMAGE");
  });

  it("rejects files over 2 MB before decoding", async () => {
    const huge = new Uint8Array(COMPANION_MAX_IMAGE_BYTES + 1);
    huge.set([0xff, 0xd8, 0xff]);
    const error = await rejection(huge);
    expect([error.status, error.code]).toEqual([413, "PAYLOAD_TOO_LARGE"]);
  });

  it("rejects decompression bombs (small file, huge pixel count)", async () => {
    const bomb = await sharp({ create: { width: 9000, height: 9000, channels: 3, background: "#ffffff" } })
      .png({ compressionLevel: 9 })
      .toBuffer();
    expect(bomb.length).toBeLessThan(COMPANION_MAX_IMAGE_BYTES);
    const error = await rejection(new Uint8Array(bomb));
    expect(error.message).toMatch(/çözünürlüğü çok yüksek/);
  });

  it("rejects animated images and tiny ones", async () => {
    const frame = (color: string) => sharp({ create: { width: 32, height: 32, channels: 3, background: color } }).png().toBuffer();
    const animated = await sharp([await frame("#ff0000"), await frame("#00ff00")], { join: { animated: true } })
      .webp()
      .toBuffer();
    expect((await sharp(animated).metadata()).pages).toBe(2);
    expect((await rejection(new Uint8Array(animated))).message).toMatch(/Hareketli/);
    const tiny = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#000" } }).png().toBuffer();
    expect((await rejection(new Uint8Array(tiny))).message).toMatch(/çok küçük/);
  });
});
