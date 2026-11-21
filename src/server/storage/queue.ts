import "server-only";
import { and, eq, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { learningResource, storageDeletionQueue, studentImage } from "@/db/schema";
import { imageStorageConfigured, imageStore } from "@/server/images/config";
import { isImageKey } from "@/server/images/store";
import { isResourceKey, resourceStorageConfigured, resourceStore } from "@/server/resources/storage";
import type { ObjectStore } from "./object-store";

export type StorageDeletionResult = { deleted: number; failed: number };

/** The store a queued key belongs to (by its prefix and pattern), or null if that store isn't set up here. */
function storeFor(key: string): ObjectStore | "unknown" | null {
  if (isImageKey(key)) return imageStorageConfigured() ? imageStore() : null;
  if (isResourceKey(key)) return resourceStorageConfigured() ? resourceStore() : null;
  return "unknown";
}

type Executor = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** A key still recorded as a photo or a resource file is never deleted. */
async function keyInUse(tx: Executor, key: string): Promise<boolean> {
  const [image] = await tx.select({ id: studentImage.id }).from(studentImage).where(eq(studentImage.storageKey, key));
  if (image) return true;
  const [resource] = await tx
    .select({ id: learningResource.id })
    .from(learningResource)
    .where(eq(learningResource.storageKey, key));
  return Boolean(resource);
}

/**
 * Deletes due objects from storage (photos and resource files), one queue row at a time. A row is
 * locked while its object is deleted and removed only afterwards, so a failure (network, storage
 * outage) leaves it for a later run with a growing delay; concurrent runs skip rows another run
 * holds. A key that is still in use is never deleted (its queue row is dropped instead). Keys of a
 * store that isn't configured in this environment stay queued.
 */
export async function processStorageDeletions(limit = 200): Promise<StorageDeletionResult> {
  const result: StorageDeletionResult = { deleted: 0, failed: 0 };
  if (!imageStorageConfigured() && !resourceStorageConfigured()) return result;
  const due = await db
    .select({ key: storageDeletionQueue.storageKey })
    .from(storageDeletionQueue)
    .where(lte(storageDeletionQueue.notBefore, sql`now()`))
    .orderBy(storageDeletionQueue.notBefore)
    .limit(limit);

  for (const { key } of due) {
    const store = storeFor(key);
    if (store === null) continue;
    const outcome = await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ key: storageDeletionQueue.storageKey })
        .from(storageDeletionQueue)
        .where(and(eq(storageDeletionQueue.storageKey, key), lte(storageDeletionQueue.notBefore, sql`now()`)))
        .for("update", { skipLocked: true });
      if (!row) return "skipped" as const;
      const inUse = await keyInUse(tx, key);
      if (!inUse) {
        try {
          if (store === "unknown") throw new Error("No storage accepts this key");
          await store.delete(key);
        } catch (error) {
          console.error("[storage] deletion failed; will retry", error);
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
 * Safety net for stored objects that have no record and no queue row (e.g. written by hand, or
 * left by a bug): those older than `minAgeHours` are queued for deletion. Only keys of the store's
 * own pattern are considered, so nothing else in the store is ever touched.
 */
export async function queueOrphanedObjects(
  store: ObjectStore,
  referenced: (keys: string[]) => Promise<Set<string>>,
  minAgeHours: number,
): Promise<number> {
  const cutoff = Date.now() - minAgeHours * 3600_000;
  let cursor: string | undefined;
  let queued = 0;
  do {
    const page = await store.list(cursor);
    const old = page.objects.filter((o) => o.uploadedAt.getTime() < cutoff).map((o) => o.key);
    for (let i = 0; i < old.length; i += 500) {
      const batch = old.slice(i, i + 500);
      const known = await referenced(batch);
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
