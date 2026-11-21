// Prepares a photo in the browser before it is sent: checks the type by its bytes, applies the
// camera rotation, scales it down and re-encodes it as JPEG. Re-encoding through a canvas also
// drops EXIF (location, camera), so it never leaves the device. The server checks and cleans
// the file again; nothing here is trusted.
import { COMPANION_IMAGE_MAX_EDGE, COMPANION_MAX_IMAGE_BYTES } from "@/lib/companion-config";
import { sniffImageType } from "@/lib/image-format";

export type PreparedImage = {
  file: File;
  /** Object URL for the preview; revoke when no longer shown. */
  url: string;
  width: number;
  height: number;
};

/** Larger originals are refused before decoding (a phone photo is usually 2-8 MB). */
const MAX_ORIGINAL_BYTES = 25 * 1024 * 1024;

export class ImagePrepareError extends Error {}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

export async function prepareImage(file: File): Promise<PreparedImage> {
  if (file.size > MAX_ORIGINAL_BYTES) throw new ImagePrepareError("Fotoğraf çok büyük. Daha küçük bir fotoğraf seç.");
  if (!sniffImageType(new Uint8Array(await file.slice(0, 16).arrayBuffer()))) {
    throw new ImagePrepareError("Yalnızca JPEG, PNG veya WebP fotoğraf gönderebilirsin.");
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new ImagePrepareError("Bu fotoğraf açılamadı; dosya bozuk olabilir.");
  }
  try {
    const scale = Math.min(1, COMPANION_IMAGE_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new ImagePrepareError("Tarayıcın fotoğrafı hazırlayamadı.");
    // Transparent areas become white, as on the server.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    for (const quality of [0.88, 0.75, 0.6]) {
      const blob = await toBlob(canvas, quality);
      if (blob && blob.size <= COMPANION_MAX_IMAGE_BYTES) {
        return {
          file: new File([blob], "fotograf.jpg", { type: "image/jpeg" }),
          url: URL.createObjectURL(blob),
          width,
          height,
        };
      }
    }
    throw new ImagePrepareError("Fotoğraf 2 MB'tan küçük hâle getirilemedi. Başka bir fotoğraf dene.");
  } finally {
    bitmap.close();
  }
}
