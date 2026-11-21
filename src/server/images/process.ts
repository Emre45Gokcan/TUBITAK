// Validation and clean-up of an uploaded photo before it is stored or shown to the AI.
// No "server-only" or DB imports, so it is unit-tested directly (sharp runs on the server only).
import sharp, { type Metadata } from "sharp";
import { COMPANION_IMAGE_MAX_EDGE, COMPANION_MAX_IMAGE_BYTES } from "@/lib/companion-config";
import { type CompanionImageType, sniffImageType } from "@/lib/image-format";
import { RobotApiError } from "@/server/robot/errors";

// Decoded images are not cached between requests (memory stays flat on serverless functions).
sharp.cache(false);

/** ~40 megapixels: any real phone photo, but not a decompression bomb (a small file that decodes to gigabytes). */
export const MAX_INPUT_PIXELS = 40_000_000;
const MIN_EDGE = 16;
const FORMAT_OF: Record<CompanionImageType, string> = { "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp" };

/** A photo as it is stored and sent to the AI: re-encoded JPEG, no metadata. */
export type ProcessedImage = {
  data: Uint8Array;
  contentType: "image/jpeg";
  width: number;
  height: number;
};

const invalid = (message: string) => new RobotApiError(400, "INVALID_IMAGE", message);

/**
 * Accepts only a real, single-frame JPEG, PNG or WebP of at most 2 MB, judged by its contents.
 * The image is decoded and re-encoded from its pixels, so EXIF (camera, GPS location, date),
 * XMP, IPTC, ICC profiles, comments, thumbnails and anything appended to the file are dropped.
 * Camera rotation is applied first, transparency is put on white, and the longest edge is
 * limited to COMPANION_IMAGE_MAX_EDGE.
 */
export async function processImageUpload(bytes: Uint8Array): Promise<ProcessedImage> {
  if (bytes.byteLength === 0) throw invalid("Görsel dosyası boş.");
  if (bytes.byteLength > COMPANION_MAX_IMAGE_BYTES) {
    throw new RobotApiError(413, "PAYLOAD_TOO_LARGE", "Görsel en fazla 2 MB olabilir.");
  }
  const type = sniffImageType(bytes);
  if (!type) throw invalid("Yalnızca JPEG, PNG veya WebP fotoğraf yükleyebilirsin.");

  // failOn "warning": a truncated or damaged file is rejected instead of half-decoded.
  const options = { failOn: "warning", limitInputPixels: MAX_INPUT_PIXELS } as const;
  let metadata: Metadata;
  try {
    metadata = await sharp(bytes, options).metadata();
  } catch (error) {
    throw imageError(error);
  }
  if (metadata.format !== FORMAT_OF[type]) throw invalid("Görsel dosyası bozuk ya da desteklenmeyen bir biçimde.");
  if ((metadata.pages ?? 1) > 1) throw invalid("Hareketli görseller desteklenmez; tek bir fotoğraf yükle.");
  if (!metadata.width || !metadata.height || metadata.width < MIN_EDGE || metadata.height < MIN_EDGE) {
    throw invalid("Görsel çok küçük.");
  }

  try {
    const { data, info } = await sharp(bytes, options)
      .rotate()
      .resize(COMPANION_IMAGE_MAX_EDGE, COMPANION_IMAGE_MAX_EDGE, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 85, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    return { data: new Uint8Array(data), contentType: "image/jpeg", width: info.width, height: info.height };
  } catch (error) {
    throw imageError(error);
  }
}

function imageError(error: unknown) {
  if (error instanceof Error && /pixel limit/i.test(error.message)) {
    return invalid("Görselin çözünürlüğü çok yüksek. Daha küçük bir fotoğraf yükle.");
  }
  return invalid("Görsel açılamadı; dosya bozuk olabilir. Başka bir fotoğraf dene.");
}
