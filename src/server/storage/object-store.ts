// Private object storage, shared by student photos (Phase 5) and teachers' learning resources
// (Phase 7B). The database keeps only server-chosen keys; the bytes are only ever served through
// authorized routes. No "server-only": the key rules and the local store are unit-tested.
import { mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

/** Which keys a store accepts: one folder (prefix) and one strict pattern. */
export type KeyRule = { label: string; prefix: string; isKey(key: string): boolean };

export interface ObjectStore {
  readonly kind: "local" | "vercel-blob";
  /** Never overwrites: keys are random and written once. */
  put(key: string, data: Uint8Array, contentType: string): Promise<void>;
  /** Null when the object does not exist. */
  get(key: string): Promise<Uint8Array | null>;
  /** Also succeeds when the object is already gone, so a failed deletion can simply be retried. */
  delete(key: string): Promise<void>;
  /** One page of stored objects of this rule, for the orphan sweep. */
  list(cursor?: string): Promise<{ objects: { key: string; uploadedAt: Date }[]; cursor: string | null }>;
}

export function assertKey(rule: KeyRule, key: string) {
  if (!rule.isKey(key)) throw new Error(`Invalid ${rule.label} storage key`);
}

/**
 * Files under one local directory (development and tests). Keys are validated against the rule's
 * strict pattern and the resolved path must stay inside the rule's folder, so no key can reach
 * other files.
 */
export function localObjectStore(directory: string, rule: KeyRule): ObjectStore {
  const root = path.resolve(directory);
  const folder = path.join(root, rule.prefix);
  const fileFor = (key: string) => {
    assertKey(rule, key);
    const file = path.resolve(root, key);
    if (!file.startsWith(folder)) throw new Error(`${rule.label} storage key escapes the storage directory`);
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
        const key = `${rule.prefix}${name}`;
        if (!rule.isKey(key)) continue;
        const info = await stat(fileFor(key)).catch(() => null);
        if (info?.isFile()) objects.push({ key, uploadedAt: info.mtime });
      }
      return { objects, cursor: null };
    },
  };
}
