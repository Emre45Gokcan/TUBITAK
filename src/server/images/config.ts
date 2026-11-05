import "server-only";
import path from "node:path";
import { vercelBlobImageStore } from "./blob-store";
import { type ImageStore, localImageStore } from "./store";

type StorageKind = "local" | "vercel-blob";

/**
 * Where photos are kept. Locally: files under IMAGE_STORAGE_DIR (default .data/student-images,
 * git-ignored). On Vercel only a private Vercel Blob store is allowed (IMAGE_STORAGE=vercel-blob);
 * a function's file system is temporary and shared by nobody, so "local" is never used there.
 */
function storageKind(): StorageKind | null {
  const configured = process.env.IMAGE_STORAGE;
  if (configured === "vercel-blob") return "vercel-blob";
  if (process.env.VERCEL) return null;
  return !configured || configured === "local" ? "local" : null;
}

/** Storage is set up (photos may exist), whether or not new uploads are currently allowed. */
export function imageStorageConfigured(): boolean {
  return storageKind() !== null;
}

/**
 * Off on every Vercel deployment until STUDENT_IMAGES_ENABLED=1 *and* a private Blob store are
 * configured there, so merging this code changes nothing in production. Locally it is on.
 * Even when on, students can only send photos in assignments whose teacher allowed it.
 */
export function studentImagesEnabled(): boolean {
  if (!imageStorageConfigured()) return false;
  return process.env.STUDENT_IMAGES_ENABLED === "1" || !process.env.VERCEL;
}

let store: ImageStore | undefined;

export function imageStore(): ImageStore {
  if (store) return store;
  const kind = storageKind();
  if (kind === "vercel-blob") store = vercelBlobImageStore();
  else if (kind === "local") store = localImageStore(process.env.IMAGE_STORAGE_DIR || path.join(".data", "student-images"));
  else throw new Error("Image storage is not configured (set IMAGE_STORAGE=vercel-blob on Vercel).");
  return store;
}
