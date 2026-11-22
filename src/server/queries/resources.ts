import "server-only";
import { and, asc, count, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db } from "@/db";
import { assignment, assignmentResource, auditEvent, classroom, learningResource, messageSource, resourceChunk } from "@/db/schema";
import { RESOURCE_LIMITS, RETRIEVAL_LIMITS } from "@/lib/resources";
import { assignmentStatus } from "@/lib/assignment";
import { uuidSchema } from "@/lib/validation";
import { rankChunks, queryTerms } from "@/server/resources/retrieve";
import { resourceStorageConfigured, resourcesEnabled } from "@/server/resources/storage";
import { bestExcerpt, requiredMatches } from "@/server/resources/text";
import { requireRole } from "@/server/session";

const PREVIEW_CHUNKS = 40;

/** The signed-in teacher's own class, or 404. */
async function ownClassroom(teacherId: string, classroomId: string) {
  if (!uuidSchema.safeParse(classroomId).success) notFound();
  const [room] = await db
    .select({ id: classroom.id, name: classroom.name, archivedAt: classroom.archivedAt })
    .from(classroom)
    .where(and(eq(classroom.id, classroomId), eq(classroom.teacherId, teacherId)));
  if (!room) notFound();
  return room;
}

async function gates() {
  return { enabled: await resourcesEnabled(), storageConfigured: resourceStorageConfigured() };
}

/** Every resource of one of the teacher's classes, with how much it is used (counts only). */
export async function getResourceLibrary(classroomId: string) {
  const teacher = await requireRole("teacher");
  const room = await ownClassroom(teacher.id, classroomId);
  const resources = await db
    .select({
      id: learningResource.id,
      title: learningResource.title,
      kind: learningResource.kind,
      byteSize: learningResource.byteSize,
      pageCount: learningResource.pageCount,
      chunkCount: learningResource.chunkCount,
      version: learningResource.version,
      archivedAt: learningResource.archivedAt,
      createdAt: learningResource.createdAt,
      updatedAt: learningResource.updatedAt,
    })
    .from(learningResource)
    .where(eq(learningResource.classroomId, room.id))
    .orderBy(sql`${learningResource.archivedAt} is not null`, desc(learningResource.createdAt));
  const ids = resources.map((r) => r.id);
  const [links, citations] = ids.length
    ? await Promise.all([
        db
          .select({ id: assignmentResource.resourceId, total: count() })
          .from(assignmentResource)
          .where(inArray(assignmentResource.resourceId, ids))
          .groupBy(assignmentResource.resourceId),
        db
          .select({ id: messageSource.resourceId, total: count() })
          .from(messageSource)
          .where(
            and(
              inArray(messageSource.resourceId, ids),
              eq(messageSource.cited, true),
              gt(messageSource.createdAt, sql`now() - interval '30 days'`),
            ),
          )
          .groupBy(messageSource.resourceId),
      ])
    : [[], []];
  const linked = new Map(links.map((l) => [l.id, l.total]));
  const cited = new Map(citations.map((c) => [c.id, c.total]));
  return {
    classroom: room,
    gates: await gates(),
    limits: RESOURCE_LIMITS,
    resources: resources.map((r) => ({ ...r, assignments: linked.get(r.id) ?? 0, citedLast30Days: cited.get(r.id) ?? 0 })),
  };
}

/** One resource of the teacher's class: facts, the chunks the robot can see, where it is used, its history. */
export async function getResourceDetail(classroomId: string, resourceId: string) {
  const teacher = await requireRole("teacher");
  const room = await ownClassroom(teacher.id, classroomId);
  if (!uuidSchema.safeParse(resourceId).success) notFound();
  const [resource] = await db
    .select()
    .from(learningResource)
    .where(and(eq(learningResource.id, resourceId), eq(learningResource.classroomId, room.id)));
  if (!resource) notFound();

  const [chunks, usedBy, events] = await Promise.all([
    db
      .select({ ordinal: resourceChunk.ordinal, page: resourceChunk.page, heading: resourceChunk.heading, content: resourceChunk.content })
      .from(resourceChunk)
      .where(eq(resourceChunk.resourceId, resource.id))
      .orderBy(asc(resourceChunk.ordinal))
      .limit(PREVIEW_CHUNKS),
    db
      .select({
        id: assignment.id,
        title: assignment.title,
        sourcesMode: assignment.sourcesMode,
        publishedAt: assignment.publishedAt,
        archivedAt: assignment.archivedAt,
      })
      .from(assignmentResource)
      .innerJoin(assignment, eq(assignment.id, assignmentResource.assignmentId))
      .where(eq(assignmentResource.resourceId, resource.id))
      .orderBy(asc(assignment.title)),
    db
      .select({ id: auditEvent.id, action: auditEvent.action, details: auditEvent.details, createdAt: auditEvent.createdAt })
      .from(auditEvent)
      .where(and(eq(auditEvent.targetType, "learning_resource"), eq(auditEvent.targetId, resource.id)))
      .orderBy(desc(auditEvent.createdAt))
      .limit(30),
  ]);
  // Never the storage key (the file is served only by the teacher's download route).
  const facts = {
    id: resource.id,
    title: resource.title,
    kind: resource.kind,
    byteSize: resource.byteSize,
    pageCount: resource.pageCount,
    chunkCount: resource.chunkCount,
    version: resource.version,
    archivedAt: resource.archivedAt,
    createdAt: resource.createdAt,
    updatedAt: resource.updatedAt,
  };
  return {
    classroom: room,
    gates: await gates(),
    resource: facts,
    chunks,
    usedBy: usedBy.map((a) => ({ ...a, status: assignmentStatus(a) })),
    events,
  };
}

/**
 * The sources card of an assignment page: the class's resources, which ones the assignment uses,
 * and (optionally) what the server would retrieve for a test question, without any AI call.
 */
export async function getAssignmentSources(classroomId: string, assignmentId: string, testQuestion?: string) {
  const teacher = await requireRole("teacher");
  const room = await ownClassroom(teacher.id, classroomId);
  if (!uuidSchema.safeParse(assignmentId).success) notFound();
  const [row] = await db
    .select({ id: assignment.id, sourcesMode: assignment.sourcesMode, revision: assignment.revision, archivedAt: assignment.archivedAt })
    .from(assignment)
    .where(and(eq(assignment.id, assignmentId), eq(assignment.classroomId, room.id)));
  if (!row) notFound();

  const [resources, selected] = await Promise.all([
    db
      .select({
        id: learningResource.id,
        title: learningResource.title,
        kind: learningResource.kind,
        chunkCount: learningResource.chunkCount,
        archivedAt: learningResource.archivedAt,
      })
      .from(learningResource)
      .where(eq(learningResource.classroomId, room.id))
      .orderBy(sql`${learningResource.archivedAt} is not null`, asc(learningResource.title)),
    db.select({ id: assignmentResource.resourceId }).from(assignmentResource).where(eq(assignmentResource.assignmentId, row.id)),
  ]);

  const question = testQuestion?.trim().slice(0, 300) ?? "";
  let test: null | {
    question: string;
    terms: string[];
    needed: number;
    results: { title: string; page: number | null; heading: string | null; matched: number; selected: boolean; excerpt: string }[];
  } = null;
  if (question) {
    const terms = queryTerms(question);
    const needed = requiredMatches(terms.length);
    const ranked = row.sourcesMode === "off" ? [] : await rankChunks({ assignmentId: row.id, classroomId: room.id }, terms);
    let kept = 0;
    test = {
      question,
      terms: terms.map((t) => t.lower),
      needed,
      results: ranked.map((chunk) => {
        const selected = chunk.matched >= needed && kept < RETRIEVAL_LIMITS.maxChunks;
        if (selected) kept++;
        return {
          title: chunk.title,
          page: chunk.page,
          heading: chunk.heading,
          matched: chunk.matched,
          selected,
          excerpt: bestExcerpt(chunk.content, terms),
        };
      }),
    };
  }

  return {
    gates: await gates(),
    assignment: row,
    resources,
    selectedIds: selected.map((s) => s.id),
    test,
  };
}
