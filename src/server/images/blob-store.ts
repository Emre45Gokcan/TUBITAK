import "server-only";
import { del, get, list, put } from "@vercel/blob";
import { IMAGE_KEY_PREFIX, type ImageStore, isImageKey } from "./store";

function assertKey(key: string) {
  if (!isImageKey(key)) throw new Error("Invalid image storage key");
}

/**
 * Vercel Blob in private mode: objects have no public URL and every read needs the store's
 * credentials (OIDC on Vercel, or BLOB_READ_WRITE_TOKEN), which never leave the server.
 * The store itself must be created as a *private* store (the access mode can't be changed later).
 */
export function vercelBlobImageStore(): ImageStore {
  return {
    kind: "vercel-blob",
    async put(key, data, contentType) {
      assertKey(key);
      await put(key, Buffer.from(data), {
        access: "private",
        contentType,
        addRandomSuffix: false,
        allowOverwrite: false,
      });
    },
    async get(key) {
      assertKey(key);
      // useCache: false: a deleted photo must not be served from a CDN copy.
      const result = await get(key, { access: "private", useCache: false });
      if (!result || result.statusCode !== 200) return null;
      return new Uint8Array(await new Response(result.stream).arrayBuffer());
    },
    async delete(key) {
      assertKey(key);
      await del(key);
    },
    async list(cursor) {
      const page = await list({ prefix: IMAGE_KEY_PREFIX, cursor, limit: 1000 });
      return {
        objects: page.blobs.filter((b) => isImageKey(b.pathname)).map((b) => ({ key: b.pathname, uploadedAt: b.uploadedAt })),
        cursor: page.hasMore && page.cursor ? page.cursor : null,
      };
    },
  };
}
