import "server-only";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { storageDeletionQueue, studentImage } from "@/db/schema";
import { imageStorageConfigured, imageStore } from "./config";
import type { ProcessedImage } from "./process";
import { newImageKey } from "./store";
import { queueOrphanedObjects } from "@/server/storage/queue";

type Executor = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** A pending upload is deleted after this, unless its turn attached it to a message first. */
const PENDING_UPLOAD_GRACE = sql`now() + interval '1 hour'`;
/** Stored objects younger than this are never treated as orphans (uploads may still be running). */
export const ORPHAN_MIN_AGE_HOURS = 24;

/**
 * Writes a student's photo to private storage *after* queueing its key for deletion an hour from
 * now. Whatever happens next (AI error, timeout, crash), the object can't be left behind: only
 * `attachPendingImage` removes that queue row.
 */
export async function storePendingImage(image: ProcessedImage): Promise<string> {
  const key = newImageKey();
  await db.insert(storageDeletionQueue).values({ storageKey: key, notBefore: PENDING_UPLOAD_GRACE });
  await imageStore().put(key, image.data, image.contentType);
  return key;
}

/**
 * In the transaction that saves the student's message: records the photo for that message and
 * takes its key off the deletion queue. Fails (rolling the turn back) if the key is no longer
 * queued, i.e. the pending upload already expired and was deleted.
 */
export async function attachPendingImage(tx: Executor, messageId: string, key: string, image: ProcessedImage) {
  const claimed = await tx
    .delete(storageDeletionQueue)
    .where(eq(storageDeletionQueue.storageKey, key))
    .returning({ key: storageDeletionQueue.storageKey });
  if (claimed.length !== 1) throw new Error("Pending image upload is no longer available");
  const [row] = await tx
    .insert(studentImage)
    .values({
      messageId,
      storageKey: key,
      contentType: image.contentType,
      byteSize: image.data.byteLength,
      width: image.width,
      height: image.height,
    })
    .returning({ id: studentImage.id });
  return row.id;
}

/** The turn failed after the photo was written: delete it now, or leave it to the queue. */
export async function discardPendingImage(key: string) {
  try {
    await imageStore().delete(key);
    await db.delete(storageDeletionQueue).where(eq(storageDeletionQueue.storageKey, key));
  } catch (error) {
    console.error("[images] could not discard a failed upload; the deletion queue will retry", error);
    await db
      .update(storageDeletionQueue)
      .set({ notBefore: sql`now()` })
      .where(eq(storageDeletionQueue.storageKey, key))
      .catch(() => {});
  }
}

// The shared queue handles photos and resource files alike (see server/storage/queue.ts).
export { processStorageDeletions, type StorageDeletionResult } from "@/server/storage/queue";

/**
 * Safety net for photo objects that have no photo row and no queue row (e.g. written by hand, or
 * left by a bug): those older than ORPHAN_MIN_AGE_HOURS are queued for deletion. Only keys of the
 * image key pattern are considered, so nothing else in the store is ever touched.
 */
export async function queueOrphanedImages(minAgeHours = ORPHAN_MIN_AGE_HOURS): Promise<number> {
  if (!imageStorageConfigured()) return 0;
  return queueOrphanedObjects(
    imageStore(),
    async (keys) =>
      new Set(
        (await db.select({ key: studentImage.storageKey }).from(studentImage).where(inArray(studentImage.storageKey, keys))).map(
          (r) => r.key,
        ),
      ),
    minAgeHours,
  );
}
