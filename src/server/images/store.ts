// Private object storage for student photos. The database keeps only the key and a few facts
// (size, dimensions); the bytes live here and are only ever served through an authorized route.
// No "server-only": the key rules and the local store are unit-tested.
import { randomUUID } from "node:crypto";
import { type KeyRule, type ObjectStore, localObjectStore } from "@/server/storage/object-store";

export const IMAGE_KEY_PREFIX = "student-images/";
const KEY_PATTERN = /^student-images\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$/;

export type ImageStore = ObjectStore;

/** A new key, chosen by the server (nothing from the upload: no file name, no path). */
export function newImageKey(): string {
  return `${IMAGE_KEY_PREFIX}${randomUUID()}.jpg`;
}

export function isImageKey(key: string): boolean {
  return KEY_PATTERN.test(key);
}

export const IMAGE_KEYS: KeyRule = { label: "image", prefix: IMAGE_KEY_PREFIX, isKey: isImageKey };

/**
 * Files under one local directory (development and tests). Keys are validated against a strict
 * pattern and the resolved path must stay inside the directory, so no key can reach other files.
 */
export function localImageStore(directory: string): ImageStore {
  return localObjectStore(directory, IMAGE_KEYS);
}
