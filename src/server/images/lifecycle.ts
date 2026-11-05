import "server-only";
import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { storageDeletionQueue, studentImage } from "@/db/schema";
import { imageStorageConfigured, imageStore } from "./config";
import type { ProcessedImage } from "./process";
import { newImageKey } from "./store";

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

export type StorageDeletionResult = { deleted: number; failed: number };

/**
 * Deletes due objects from storage, one queue row at a time. A row is locked while its object is
 * deleted and removed only afterwards, so a failure (network, storage outage) leaves it for a
 * later run with a growing delay; concurrent runs skip rows another run holds. A key that is
 * still recorded as a photo is never deleted (its queue row is dropped instead).
 */
export async function processStorageDeletions(limit = 200): Promise<StorageDeletionResult> {
  const result: StorageDeletionResult = { deleted: 0, failed: 0 };
  if (!imageStorageConfigured()) return result;
  const due = await db
    .select({ key: storageDeletionQueue.storageKey })
    .from(storageDeletionQueue)
    .where(lte(storageDeletionQueue.notBefore, sql`now()`))
    .orderBy(storageDeletionQueue.notBefore)
    .limit(limit);

  for (const { key } of due) {
    const outcome = await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ key: storageDeletionQueue.storageKey })
        .from(storageDeletionQueue)
        .where(and(eq(storageDeletionQueue.storageKey, key), lte(storageDeletionQueue.notBefore, sql`now()`)))
        .for("update", { skipLocked: true });
      if (!row) return "skipped" as const;
      const [inUse] = await tx.select({ id: studentImage.id }).from(studentImage).where(eq(studentImage.storageKey, key));
      if (!inUse) {
        try {
          await imageStore().delete(key);
        } catch (error) {
          console.error("[images] storage deletion failed; will retry", error);
          await tx
            .update(storageDeletionQueue)
            .set({
              attempts: sql`${storageDeletionQueue.attempts} + 1`,
              lastAttemptAt: sql`now()`,
              // 5, 10, 15 … minutes, at most 6 hours between attempts.
              notBefore: sql`now() + make_interval(mins => least(5 * (${storageDeletionQueue.attempts} + 1), 360))`,
            })
            .where(eq(storageDeletionQueue.storageKey, key));
          return "failed" as const;
        }
      }
      await tx.delete(storageDeletionQueue).where(eq(storageDeletionQueue.storageKey, key));
      return inUse ? ("skipped" as const) : ("deleted" as const);
    });
    if (outcome === "deleted") result.deleted++;
    if (outcome === "failed") result.failed++;
  }
  return result;
}

/**
 * Safety net for objects that have no photo row and no queue row (e.g. written by hand, or left
 * by a bug): those older than ORPHAN_MIN_AGE_HOURS are queued for deletion. Only keys of the
 * image key pattern are considered, so nothing else in the store is ever touched.
 */
export async function queueOrphanedImages(minAgeHours = ORPHAN_MIN_AGE_HOURS): Promise<number> {
  if (!imageStorageConfigured()) return 0;
  const cutoff = Date.now() - minAgeHours * 3600_000;
  let cursor: string | undefined;
  let queued = 0;
  do {
    const page = await imageStore().list(cursor);
    const old = page.objects.filter((o) => o.uploadedAt.getTime() < cutoff).map((o) => o.key);
    for (let i = 0; i < old.length; i += 500) {
      const batch = old.slice(i, i + 500);
      const referenced = await db
        .select({ key: studentImage.storageKey })
        .from(studentImage)
        .where(inArray(studentImage.storageKey, batch));
      const known = new Set(referenced.map((r) => r.key));
      const orphans = batch.filter((key) => !known.has(key));
      if (orphans.length) {
        // Keys already queued (pending uploads, earlier failures) keep their row as is.
        const rows = await db
          .insert(storageDeletionQueue)
          .values(orphans.map((storageKey) => ({ storageKey })))
          .onConflictDoNothing()
          .returning({ key: storageDeletionQueue.storageKey });
        queued += rows.length;
      }
    }
    cursor = page.cursor ?? undefined;
  } while (cursor);
  return queued;
}
