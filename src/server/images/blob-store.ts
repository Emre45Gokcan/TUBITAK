import "server-only";
import { vercelBlobObjectStore } from "@/server/storage/blob-store";
import { IMAGE_KEYS, type ImageStore } from "./store";

/** Student photos in a private Vercel Blob store (see vercelBlobObjectStore). */
export function vercelBlobImageStore(): ImageStore {
  return vercelBlobObjectStore(IMAGE_KEYS);
}
