// Synthetic test pictures (generated, no real photos). Used by unit, DB and E2E tests only.
import sharp from "sharp";

/** Marker written into EXIF; it must never survive processing. */
export const EXIF_MARKER = "SENTETIK-KAMERA-ISARETI";

/** A small coloured picture with a bar, so rotation and size are checkable. */
export async function syntheticImage(
  format: "jpeg" | "png" | "webp",
  options: { width?: number; height?: number; exif?: boolean; orientation?: number } = {},
): Promise<Buffer> {
  const width = options.width ?? 320;
  const height = options.height ?? 200;
  const bar = await sharp({ create: { width: Math.max(1, Math.floor(width / 4)), height, channels: 3, background: "#d62828" } })
    .png()
    .toBuffer();
  let image = sharp({ create: { width, height, channels: 4, background: { r: 40, g: 110, b: 200, alpha: 1 } } }).composite([
    { input: bar, left: 0, top: 0 },
  ]);
  image = image.toFormat(format);
  if (options.exif) {
    // IFD0: camera and owner; IFD3: GPS position (Istanbul).
    image = image.withExif({
      IFD0: { Make: "SentetikKamera", Copyright: EXIF_MARKER },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "41/1 0/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "28/1 58/1 0/1" },
    });
  }
  if (options.orientation) image = image.withMetadata({ orientation: options.orientation });
  return image.toBuffer();
}
