// Private object storage for student photos. The database keeps only the key and a few facts
// (size, dimensions); the bytes live here and are only ever served through an authorized route.
// No "server-only": the key rules and the local store are unit-tested.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

export const IMAGE_KEY_PREFIX = "student-images/";
const KEY_PATTERN = /^student-images\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$/;

export interface ImageStore {
  readonly kind: "local" | "vercel-blob";
  /** Never overwrites: keys are random and written once. */
  put(key: string, data: Uint8Array, contentType: string): Promise<void>;
  /** Null when the object does not exist. */
  get(key: string): Promise<Uint8Array | null>;
  /** Also succeeds when the object is already gone, so a failed deletion can simply be retried. */
  delete(key: string): Promise<void>;
  /** One page of stored image objects, for the orphan sweep. */
  list(cursor?: string): Promise<{ objects: { key: string; uploadedAt: Date }[]; cursor: string | null }>;
}

/** A new key, chosen by the server (nothing from the upload: no file name, no path). */
export function newImageKey(): string {
  return `${IMAGE_KEY_PREFIX}${randomUUID()}.jpg`;
}

export function isImageKey(key: string): boolean {
  return KEY_PATTERN.test(key);
}

function assertKey(key: string) {
  if (!isImageKey(key)) throw new Error("Invalid image storage key");
}

/**
 * Files under one local directory (development and tests). Keys are validated against a strict
 * pattern and the resolved path must stay inside the directory, so no key can reach other files.
 */
export function localImageStore(directory: string): ImageStore {
  const root = path.resolve(directory);
  const folder = path.join(root, IMAGE_KEY_PREFIX);
  const fileFor = (key: string) => {
    assertKey(key);
    const file = path.resolve(root, key);
    if (!file.startsWith(folder)) throw new Error("Image storage key escapes the storage directory");
    return file;
  };

  return {
    kind: "local",
    async put(key, data) {
      const file = fileFor(key);
      await mkdir(folder, { recursive: true, mode: 0o700 });
      // "wx": fails if the file exists (a key is never reused); readable by this user only.
      await writeFile(file, data, { flag: "wx", mode: 0o600 });
    },
    async get(key) {
      try {
        return new Uint8Array(await readFile(fileFor(key)));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    async delete(key) {
      try {
        await unlink(fileFor(key));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    },
    async list() {
      let names: string[];
      try {
        names = await readdir(folder);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return { objects: [], cursor: null };
        throw error;
      }
      const objects = [];
      for (const name of names) {
        const key = `${IMAGE_KEY_PREFIX}${name}`;
        if (!isImageKey(key)) continue;
        const info = await stat(fileFor(key)).catch(() => null);
        if (info?.isFile()) objects.push({ key, uploadedAt: info.mtime });
      }
      return { objects, cursor: null };
    },
  };
}
