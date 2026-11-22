// Where teachers' learning resources are stored, and whether the feature is on (Phase 7B).
import "server-only";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { ResourceKind } from "@/lib/resources";
import { platformFeatureOn } from "@/server/platform-features";
import { vercelBlobObjectStore } from "@/server/storage/blob-store";
import { type KeyRule, type ObjectStore, localObjectStore } from "@/server/storage/object-store";

export const RESOURCE_KEY_PREFIX = "learning-resources/";
const KEY_PATTERN = /^learning-resources\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|txt|md)$/;

/** A new key chosen by the server: never the uploaded file name. */
export function newResourceKey(kind: ResourceKind): string {
  return `${RESOURCE_KEY_PREFIX}${randomUUID()}.${kind}`;
}

export function isResourceKey(key: string): boolean {
  return KEY_PATTERN.test(key);
}

export const RESOURCE_KEYS: KeyRule = { label: "resource", prefix: RESOURCE_KEY_PREFIX, isKey: isResourceKey };

export const RESOURCE_CONTENT_TYPES: Record<ResourceKind, string> = {
  pdf: "application/pdf",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
};

/**
 * Locally: files under RESOURCE_STORAGE_DIR (default .data/learning-resources, git-ignored).
 * On Vercel only a private Vercel Blob store is allowed (RESOURCE_STORAGE=vercel-blob); none is
 * provisioned by this change.
 */
function storageKind(): "local" | "vercel-blob" | null {
  const configured = process.env.RESOURCE_STORAGE;
  if (configured === "vercel-blob") return "vercel-blob";
  if (process.env.VERCEL) return null;
  return !configured || configured === "local" ? "local" : null;
}

/** Storage is set up (resources may exist), whether or not new uploads are allowed. */
export function resourceStorageConfigured(): boolean {
  return storageKind() !== null;
}

/**
 * Needs resource storage (a private Blob store on Vercel) and the admin's platform switch, which is
 * on until turned off (RESOURCES_ENABLED=0 forces it off). When off, nothing can be uploaded and no
 * assignment retrieves sources (its setting is kept).
 */
export async function resourcesEnabled(): Promise<boolean> {
  if (!resourceStorageConfigured()) return false;
  return platformFeatureOn("resources");
}

let store: ObjectStore | undefined;

export function resourceStore(): ObjectStore {
  if (store) return store;
  const kind = storageKind();
  if (kind === "vercel-blob") {
    store = vercelBlobObjectStore(RESOURCE_KEYS);
  } else if (kind === "local") {
    store = localObjectStore(process.env.RESOURCE_STORAGE_DIR || path.join(".data", "learning-resources"), RESOURCE_KEYS);
  } else {
    throw new Error("Resource storage is not configured (set RESOURCE_STORAGE=vercel-blob on Vercel).");
  }
  return store;
}
