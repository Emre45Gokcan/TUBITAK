import "server-only";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db } from "@/db";
import {
  assignment,
  auditEvent,
  classroom,
  enrollment,
  learningMessage,
  learningSession,
  messageSource,
  persona,
  personaVersion,
  studentImage,
  user,
} from "@/db/schema";
import { type AssignmentPolicy, assignmentStatus, effectiveTeaching } from "@/lib/assignment";
import { personaConfigSchema } from "@/lib/persona";
import { uuidSchema } from "@/lib/validation";
import { personalizationAllowed } from "@/server/assessments/config";
import { webRobotEnabled } from "@/server/companion/config";
import { studentImagesEnabled } from "@/server/images/config";
import { resourcesEnabled } from "@/server/resources/storage";
import { agentActiveFor } from "@/server/queries/agent";
import { transcriptAccessAllowed } from "@/server/privacy/config";
import { manageableBy } from "@/server/queries/classrooms";
import { requireRole } from "@/server/session";

const SHOWN_MESSAGES = 50;

const personaColumns = {
  personaVersionId: personaVersion.id,
  personaVersionNumber: personaVersion.version,
  personaConfig: personaVersion.config,
};

/** Assignments of a class the viewer manages (owning teacher, or admin), newest first. */
export async function listManagedAssignments(classroomId: string) {
  const viewer = await requireRole("teacher", "admin");
  if (!uuidSchema.safeParse(classroomId).success) notFound();
  const rows = await db
    .select({
      id: assignment.id,
      title: assignment.title,
      subject: assignment.subject,
      gradeLevel: assignment.gradeLevel,
      dueAt: assignment.dueAt,
      publishedAt: assignment.publishedAt,
      archivedAt: assignment.archivedAt,
      ...personaColumns,
    })
    .from(assignment)
    .innerJoin(classroom, eq(classroom.id, assignment.classroomId))
    .innerJoin(personaVersion, eq(personaVersion.id, assignment.personaVersionId))
    .where(and(eq(assignment.classroomId, classroomId), manageableBy(viewer)))
    .orderBy(sql`${assignment.archivedAt} is not null`, desc(assignment.createdAt));
  return rows.map((row) => ({ ...row, status: assignmentStatus(row), personaName: row.personaConfig.character.name }));
}

/** One assignment of the teacher's own class, with its persona version and change log. 404 otherwise. */
export async function getTeacherAssignment(classroomId: string, assignmentId: string) {
  const teacher = await requireRole("teacher");
  if (!uuidSchema.safeParse(classroomId).success || !uuidSchema.safeParse(assignmentId).success) notFound();

  const [row] = await db
    .select({
      assignment,
      classroom: {
        id: classroom.id,
        name: classroom.name,
        aiEnabled: classroom.aiEnabled,
        archivedAt: classroom.archivedAt,
        personalizationEnabled: classroom.personalizationEnabled,
      },
      personaId: persona.id,
      personaArchivedAt: persona.archivedAt,
      ...personaColumns,
    })
    .from(assignment)
    .innerJoin(classroom, eq(classroom.id, assignment.classroomId))
    .innerJoin(personaVersion, eq(personaVersion.id, assignment.personaVersionId))
    .innerJoin(persona, eq(persona.id, personaVersion.personaId))
    .where(and(eq(assignment.id, assignmentId), eq(classroom.id, classroomId), eq(classroom.teacherId, teacher.id)));
  if (!row) notFound();

  const [events, [sessions], [latest]] = await Promise.all([
    db
      .select({ id: auditEvent.id, action: auditEvent.action, details: auditEvent.details, createdAt: auditEvent.createdAt })
      .from(auditEvent)
      .where(and(eq(auditEvent.targetType, "assignment"), eq(auditEvent.targetId, assignmentId)))
      .orderBy(desc(auditEvent.createdAt))
      .limit(50),
    // Only a count here; conversations themselves are for the teacher dashboard (Phase 4).
    db.select({ total: count() }).from(learningSession).where(eq(learningSession.assignmentId, assignmentId)),
    db
      .select({ version: sql<number>`max(${personaVersion.version})`.mapWith(Number) })
      .from(personaVersion)
      .where(eq(personaVersion.personaId, row.personaId)),
  ]);

  const config = personaConfigSchema.parse(row.personaConfig);
  return {
    ...row,
    status: assignmentStatus(row.assignment),
    persona: config,
    effective: effectiveTeaching(config.teaching, row.assignment.policy),
    newerPersonaVersion: latest.version > row.personaVersionNumber ? latest.version : null,
    sessionCount: sessions.total,
    events,
  };
}

/**
 * Where the teacher's persona is in use: assignments (in the teacher's own classes) pinned to any
 * of its versions, active ones first. The persona must be the teacher's own; 404 otherwise.
 */
export async function listPersonaAssignments(personaId: string) {
  const teacher = await requireRole("teacher");
  if (!uuidSchema.safeParse(personaId).success) notFound();
  const rows = await db
    .select({
      id: assignment.id,
      title: assignment.title,
      publishedAt: assignment.publishedAt,
      archivedAt: assignment.archivedAt,
      classroomId: classroom.id,
      classroomName: classroom.name,
      personaVersionNumber: personaVersion.version,
    })
    .from(assignment)
    .innerJoin(classroom, eq(classroom.id, assignment.classroomId))
    .innerJoin(personaVersion, eq(personaVersion.id, assignment.personaVersionId))
    .innerJoin(persona, eq(persona.id, personaVersion.personaId))
    .where(and(eq(persona.id, personaId), eq(persona.ownerId, teacher.id), eq(classroom.teacherId, teacher.id)))
    .orderBy(sql`${assignment.archivedAt} is not null`, desc(assignment.createdAt));
  return rows.map((row) => ({ ...row, status: assignmentStatus(row) }));
}

/**
 * Persona versions the teacher may assign: every published version of their active personas
 * (newest first), plus `keepVersionId` (the current choice) even if its persona was archived since.
 */
export async function listAssignableVersions(keepVersionId?: string) {
  const teacher = await requireRole("teacher");
  const rows = await db
    .select({
      id: personaVersion.id,
      version: personaVersion.version,
      config: personaVersion.config,
      personaId: persona.id,
      personaName: persona.name,
      archivedAt: persona.archivedAt,
    })
    .from(personaVersion)
    .innerJoin(persona, eq(persona.id, personaVersion.personaId))
    .where(
      and(
        eq(persona.ownerId, teacher.id),
        keepVersionId ? or(isNull(persona.archivedAt), eq(personaVersion.id, keepVersionId)) : isNull(persona.archivedAt),
      ),
    )
    .orderBy(asc(persona.name), desc(personaVersion.version));

  const latestByPersona = new Map<string, number>();
  for (const r of rows) latestByPersona.set(r.personaId, Math.max(latestByPersona.get(r.personaId) ?? 0, r.version));
  return rows.map((r) => ({
    id: r.id,
    label: `${r.config.character.name} · sürüm ${r.version}${r.version === latestByPersona.get(r.personaId) ? " (en yeni)" : ""}${r.archivedAt ? " · arşivlenmiş persona" : ""}`,
    personaName: r.personaName,
    teaching: r.config.teaching,
  }));
}

/** Published, non-archived assignments of a class the student is enrolled in. */
export async function listStudentAssignments(classroomId: string) {
  const student = await requireRole("student");
  if (!uuidSchema.safeParse(classroomId).success) notFound();
  const rows = await db
    .select({
      id: assignment.id,
      title: assignment.title,
      subject: assignment.subject,
      topic: assignment.topic,
      dueAt: assignment.dueAt,
      personaConfig: personaVersion.config,
    })
    .from(assignment)
    .innerJoin(enrollment, and(eq(enrollment.classroomId, assignment.classroomId), eq(enrollment.studentId, student.id)))
    .innerJoin(personaVersion, eq(personaVersion.id, assignment.personaVersionId))
    .where(and(eq(assignment.classroomId, classroomId), isNotNull(assignment.publishedAt), isNull(assignment.archivedAt)))
    .orderBy(sql`${assignment.dueAt} is null`, asc(assignment.dueAt), desc(assignment.publishedAt));
  return rows.map(({ personaConfig, ...row }) => ({ ...row, personaName: personaConfig.character.name }));
}

/**
 * A published assignment of a class the student is enrolled in (drafts, archived assignments and
 * other classes: 404), whether the web robot can be used for it, and the student's conversation
 * under the assignment's current revision.
 */
export async function getStudentAssignment(classroomId: string, assignmentId: string) {
  const student = await requireRole("student");
  if (!uuidSchema.safeParse(classroomId).success || !uuidSchema.safeParse(assignmentId).success) notFound();

  const [row] = await db
    .select({
      id: assignment.id,
      title: assignment.title,
      instructions: assignment.instructions,
      subject: assignment.subject,
      topic: assignment.topic,
      gradeLevel: assignment.gradeLevel,
      learningObjective: assignment.learningObjective,
      dueAt: assignment.dueAt,
      // Computed by the database clock (rendering must stay pure).
      overdue: sql<boolean>`coalesce(${assignment.dueAt} < now(), false)`,
      policy: assignment.policy,
      revision: assignment.revision,
      imagesEnabled: assignment.imagesEnabled,
      personalization: assignment.personalization,
      chatEnabled: assignment.chatEnabled,
      sourcesMode: assignment.sourcesMode,
      personaConfig: personaVersion.config,
      classroom: {
        id: classroom.id,
        name: classroom.name,
        aiEnabled: classroom.aiEnabled,
        transcriptAccess: classroom.transcriptAccess,
        personalizationEnabled: classroom.personalizationEnabled,
        archivedAt: classroom.archivedAt,
      },
      teacherName: user.name,
    })
    .from(assignment)
    .innerJoin(classroom, eq(classroom.id, assignment.classroomId))
    .innerJoin(user, eq(user.id, classroom.teacherId))
    .innerJoin(enrollment, and(eq(enrollment.classroomId, classroom.id), eq(enrollment.studentId, student.id)))
    .innerJoin(personaVersion, eq(personaVersion.id, assignment.personaVersionId))
    .where(
      and(
        eq(assignment.id, assignmentId),
        eq(classroom.id, classroomId),
        isNotNull(assignment.publishedAt),
        isNull(assignment.archivedAt),
      ),
    );
  if (!row) notFound();

  // What students are told must match what teachers can actually do (platform gate + class switch).
  row.classroom.transcriptAccess = (await transcriptAccessAllowed()) && row.classroom.transcriptAccess;
  const { personaConfig, ...assignmentRow } = row;
  const config = personaConfigSchema.parse(personaConfig);
  const available = (await webRobotEnabled()) && row.classroom.aiEnabled && !row.classroom.archivedAt && row.chatEnabled;
  const base = {
    ...assignmentRow,
    persona: { name: config.character.name, description: config.character.description, avatar: config.character.avatar },
    effective: effectiveTeaching(config.teaching, row.policy as AssignmentPolicy),
    available,
    imagesAllowed: available && row.imagesEnabled && (await studentImagesEnabled()),
    // Students are told whenever their results may shape the robot's help here.
    personalizationActive:
      available && (await personalizationAllowed()) && row.classroom.personalizationEnabled && row.personalization === "topic",
    // Students are told whenever the robot may use their teacher's materials here.
    sourcesActive: available && (await resourcesEnabled()) && row.sourcesMode !== "off",
    // …and whenever the teacher-supervised agent may adapt the help (no details: no strategies, no ranges).
    agentActive: available && (await agentActiveFor(row.classroom.id, row.id)),
  };
  if (!available) return { ...base, session: null };

  // Only a session under the current revision continues; an older one belongs to old settings.
  const [latest] = await db
    .select({ id: learningSession.id })
    .from(learningSession)
    .where(
      and(
        eq(learningSession.studentId, student.id),
        eq(learningSession.assignmentId, row.id),
        eq(learningSession.assignmentRevision, row.revision),
      ),
    )
    .orderBy(desc(learningSession.lastMessageAt))
    .limit(1);
  const messages = latest
    ? (
        await db
          .select({
            id: learningMessage.id,
            role: learningMessage.role,
            content: learningMessage.content,
            emotion: learningMessage.emotion,
            inputMode: learningMessage.inputMode,
            supportMode: learningMessage.supportMode,
            imageId: studentImage.id,
          })
          .from(learningMessage)
          .leftJoin(studentImage, eq(studentImage.messageId, learningMessage.id))
          .where(eq(learningMessage.sessionId, latest.id))
          .orderBy(desc(learningMessage.createdAt))
          .limit(SHOWN_MESSAGES)
      )
        .reverse()
        // Students only learn *that* a reply was adapted (no strategy, plan or results).
        .map(({ imageId, supportMode, ...m }) => ({ ...m, adapted: supportMode === "adaptive", image: imageId ? { src: `/api/companion/images/${imageId}` } : null }))
    : [];
  // Sources the shown replies cited (only cited ones; never files or URLs).
  const cited = messages.length
    ? await db
        .select({
          messageId: messageSource.messageId,
          label: messageSource.label,
          title: messageSource.title,
          page: messageSource.page,
          heading: messageSource.heading,
          excerpt: messageSource.excerpt,
        })
        .from(messageSource)
        .where(and(inArray(messageSource.messageId, messages.map((m) => m.id)), eq(messageSource.cited, true)))
        .orderBy(asc(messageSource.label))
    : [];
  const withSources = messages.map((m) => {
    const sources = cited
      .filter((c) => c.messageId === m.id)
      .map(({ label, title, page, heading, excerpt }) => ({ label, title, page, heading, excerpt }));
    return sources.length ? { ...m, sources } : m;
  });
  return { ...base, session: latest ? { id: latest.id, messages: withSources } : null };
}
