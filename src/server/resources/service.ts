import "server-only";
import { createHash } from "node:crypto";
import { and, count, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { classroom, learningResource, resourceChunk, storageDeletionQueue } from "@/db/schema";
import { RESOURCE_LIMITS, titleFromFileName } from "@/lib/resources";
import { recordAudit } from "@/server/audit";
import { consumeRateLimit } from "@/server/rate-limit";
import { RobotApiError } from "@/server/robot/errors";
import type { CurrentUser } from "@/server/session";
import { queueOrphanedObjects } from "@/server/storage/queue";
import { type ParsedResource, ResourceError, parseResource } from "./parse";
import { RESOURCE_CONTENT_TYPES, newResourceKey, resourceStorageConfigured, resourceStore, resourcesEnabled } from "./storage";
import { foldTurkish, turkishLower } from "./text";

type Executor = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** A stored file not attached to a resource row by then is deleted (see storePendingFile). */
const PENDING_UPLOAD_GRACE = sql`now() + interval '1 hour'`;
const ORPHAN_MIN_AGE_HOURS = 24;
const INSERT_BATCH = 400;

const NOT_FOUND = () => new RobotApiError(404, "NOT_FOUND", "Sınıf ya da kaynak bulunamadı.");

/** The searchable vector of one chunk: Turkish stems (heading weighted higher) plus accent-folded words. */
export function chunkVector(heading: string | null, content: string) {
  const lowerHeading = heading ? turkishLower(heading) : "";
  return sql`setweight(to_tsvector('turkish', ${lowerHeading}), 'A') || to_tsvector('turkish', ${turkishLower(content)}) || to_tsvector('simple', ${foldTurkish(`${heading ?? ""} ${content}`)})`;
}

/** The teacher's own class (not archived), locked for this transaction. */
async function lockOwnClassroom(tx: Executor, teacherId: string, classroomId: string) {
  const [room] = await tx
    .select({ id: classroom.id, archivedAt: classroom.archivedAt })
    .from(classroom)
    .where(and(eq(classroom.id, classroomId), eq(classroom.teacherId, teacherId)))
    .for("update");
  return room ?? null;
}

/**
 * Writes the file to private storage *after* queueing its key for deletion an hour from now, so
 * whatever happens next (parse error, crash, failed transaction) it can't be left behind: only the
 * transaction that records the resource removes that queue row.
 */
async function storePendingFile(parsed: ParsedResource, bytes: Uint8Array): Promise<string> {
  const key = newResourceKey(parsed.kind);
  await db.insert(storageDeletionQueue).values({ storageKey: key, notBefore: PENDING_UPLOAD_GRACE });
  try {
    await resourceStore().put(key, bytes, RESOURCE_CONTENT_TYPES[parsed.kind]);
  } catch (error) {
    console.error("[resources] could not store a file", error);
    throw new RobotApiError(503, "INTERNAL", "Dosya şu an kaydedilemedi. Biraz sonra tekrar deneyin.");
  }
  return key;
}

async function claimPendingFile(tx: Executor, key: string) {
  const claimed = await tx
    .delete(storageDeletionQueue)
    .where(eq(storageDeletionQueue.storageKey, key))
    .returning({ key: storageDeletionQueue.storageKey });
  if (claimed.length !== 1) throw new Error("Pending resource upload is no longer available");
}

async function discardPendingFile(key: string) {
  try {
    await resourceStore().delete(key);
    await db.delete(storageDeletionQueue).where(eq(storageDeletionQueue.storageKey, key));
  } catch (error) {
    console.error("[resources] could not discard a failed upload; the deletion queue will retry", error);
    await db
      .update(storageDeletionQueue)
      .set({ notBefore: sql`now()` })
      .where(eq(storageDeletionQueue.storageKey, key))
      .catch(() => {});
  }
}

async function insertChunks(tx: Executor, resourceId: string, classroomId: string, parsed: ParsedResource) {
  for (let i = 0; i < parsed.chunks.length; i += INSERT_BATCH) {
    await tx.insert(resourceChunk).values(
      parsed.chunks.slice(i, i + INSERT_BATCH).map((chunk) => ({
        resourceId,
        classroomId,
        ordinal: chunk.ordinal,
        page: chunk.page,
        heading: chunk.heading,
        content: chunk.content,
        tsv: chunkVector(chunk.heading, chunk.content),
      })),
    );
  }
}

async function readAndParse(teacher: CurrentUser, file: File): Promise<{ bytes: Uint8Array; parsed: ParsedResource }> {
  if (file.size > RESOURCE_LIMITS.pdfMaxBytes) throw new RobotApiError(413, "PAYLOAD_TOO_LARGE", "Dosya en fazla 5 MB olabilir.");
  if (!(await consumeRateLimit(`resource-upload:${teacher.id}`, RESOURCE_LIMITS.uploadsPerHour, 3600))) {
    throw new RobotApiError(429, "RATE_LIMITED", "Çok fazla dosya yüklediniz. Biraz bekleyip tekrar deneyin.");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    return { bytes, parsed: await parseResource(bytes, file.name) };
  } catch (error) {
    if (error instanceof ResourceError) throw new RobotApiError(400, "INVALID_FILE", error.message);
    throw error;
  }
}

function sha256(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

export type SavedResource = { id: string; title: string; chunks: number; pages: number | null; version: number };

/**
 * A new resource in the teacher's own class. The class comes from the URL and is checked against
 * the session; the file is checked, read and indexed before anything is stored.
 */
export async function createResource(teacher: CurrentUser, classroomId: string, input: { title: string; file: File }): Promise<SavedResource> {
  if (!(await resourcesEnabled())) throw new RobotApiError(503, "FEATURE_DISABLED", "Ders kaynakları bu ortamda henüz kullanıma açılmadı.");
  // Ownership first (cheap, and no file is read for someone else's class).
  const [owned] = await db
    .select({ id: classroom.id, archivedAt: classroom.archivedAt })
    .from(classroom)
    .where(and(eq(classroom.id, classroomId), eq(classroom.teacherId, teacher.id)));
  if (!owned) throw NOT_FOUND();
  if (owned.archivedAt) throw new RobotApiError(403, "FORBIDDEN", "Arşivlenmiş bir sınıfa kaynak yüklenemez.");

  const { bytes, parsed } = await readAndParse(teacher, input.file);
  const title = input.title || titleFromFileName(parsed.baseName);
  const key = await storePendingFile(parsed, bytes);
  try {
    return await db.transaction(async (tx) => {
      const room = await lockOwnClassroom(tx, teacher.id, classroomId);
      if (!room) throw NOT_FOUND();
      const [{ total }] = await tx.select({ total: count() }).from(learningResource).where(eq(learningResource.classroomId, room.id));
      if (total >= RESOURCE_LIMITS.maxPerClass) {
        throw new RobotApiError(409, "INVALID_INPUT", `Bir sınıfta en fazla ${RESOURCE_LIMITS.maxPerClass} kaynak olabilir. Kullanmadıklarınızı silin.`);
      }
      const [row] = await tx
        .insert(learningResource)
        .values({
          classroomId: room.id,
          ownerId: teacher.id,
          title,
          kind: parsed.kind,
          storageKey: key,
          byteSize: bytes.byteLength,
          contentHash: sha256(bytes),
          pageCount: parsed.pageCount,
          chunkCount: parsed.chunks.length,
          charCount: parsed.charCount,
        })
        .returning({ id: learningResource.id, version: learningResource.version });
      await insertChunks(tx, row.id, room.id, parsed);
      await claimPendingFile(tx, key);
      await recordAudit(tx, {
        actorId: teacher.id,
        action: "resource.upload",
        targetType: "learning_resource",
        targetId: row.id,
        details: { classroomId: room.id, kind: parsed.kind, bytes: bytes.byteLength, pages: parsed.pageCount, chunks: parsed.chunks.length },
      });
      return { id: row.id, title, chunks: parsed.chunks.length, pages: parsed.pageCount, version: row.version };
    });
  } catch (error) {
    await discardPendingFile(key);
    throw error;
  }
}

/**
 * Replaces the file of one of the teacher's resources: same id (assignment selections stay), new
 * version, new chunks; the old chunks are gone in the same transaction (so they can never be
 * retrieved again) and the old file is queued for deletion by the database trigger.
 */
export async function replaceResource(teacher: CurrentUser, classroomId: string, resourceId: string, file: File): Promise<SavedResource> {
  if (!(await resourcesEnabled())) throw new RobotApiError(503, "FEATURE_DISABLED", "Ders kaynakları bu ortamda henüz kullanıma açılmadı.");
  const [owned] = await db
    .select({ id: learningResource.id })
    .from(learningResource)
    .innerJoin(classroom, eq(classroom.id, learningResource.classroomId))
    .where(and(eq(learningResource.id, resourceId), eq(classroom.id, classroomId), eq(classroom.teacherId, teacher.id)));
  if (!owned) throw NOT_FOUND();

  const { bytes, parsed } = await readAndParse(teacher, file);
  const key = await storePendingFile(parsed, bytes);
  try {
    return await db.transaction(async (tx) => {
      const room = await lockOwnClassroom(tx, teacher.id, classroomId);
      if (!room) throw NOT_FOUND();
      if (room.archivedAt) throw new RobotApiError(403, "FORBIDDEN", "Arşivlenmiş bir sınıfın kaynakları değiştirilemez.");
      const [current] = await tx
        .select({ id: learningResource.id, version: learningResource.version, title: learningResource.title })
        .from(learningResource)
        .where(and(eq(learningResource.id, resourceId), eq(learningResource.classroomId, room.id)))
        .for("update");
      if (!current) throw NOT_FOUND();
      await tx.delete(resourceChunk).where(eq(resourceChunk.resourceId, current.id));
      const version = current.version + 1;
      await tx
        .update(learningResource)
        .set({
          kind: parsed.kind,
          storageKey: key,
          byteSize: bytes.byteLength,
          contentHash: sha256(bytes),
          pageCount: parsed.pageCount,
          chunkCount: parsed.chunks.length,
          charCount: parsed.charCount,
          version,
        })
        .where(eq(learningResource.id, current.id));
      await insertChunks(tx, current.id, room.id, parsed);
      await claimPendingFile(tx, key);
      await recordAudit(tx, {
        actorId: teacher.id,
        action: "resource.replace",
        targetType: "learning_resource",
        targetId: current.id,
        details: { classroomId: room.id, kind: parsed.kind, bytes: bytes.byteLength, pages: parsed.pageCount, chunks: parsed.chunks.length, version },
      });
      return { id: current.id, title: current.title, chunks: parsed.chunks.length, pages: parsed.pageCount, version };
    });
  } catch (error) {
    await discardPendingFile(key);
    throw error;
  }
}

/** Resource files with no resource row and no queue row, older than a day: queued for deletion. */
export async function queueOrphanedResources(minAgeHours = ORPHAN_MIN_AGE_HOURS): Promise<number> {
  if (!resourceStorageConfigured()) return 0;
  return queueOrphanedObjects(
    resourceStore(),
    async (keys) =>
      new Set(
        (
          await db
            .select({ key: learningResource.storageKey })
            .from(learningResource)
            .where(inArray(learningResource.storageKey, keys))
        ).map((r) => r.key),
      ),
    minAgeHours,
  );
}
