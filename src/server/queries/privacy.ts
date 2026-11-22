import "server-only";
import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db } from "@/db";
import {
  agentDecision,
  agentDecisionReview,
  assessmentRecord,
  assignment,
  auditEvent,
  classroom,
  deletionRequest,
  enrollment,
  learningMessage,
  learningSession,
  personaVersion,
  messageSource,
  personalizationDecision,
  quizAttempt,
  responseReview,
  studentImage,
  user,
} from "@/db/schema";
import { type ReviewVerdict, explainReview } from "@/lib/agent";
import type { PersonaConfig } from "@/lib/persona";
import { uuidSchema } from "@/lib/validation";
import { defaultAssessmentRetentionDays } from "@/server/assessments/config";
import { recordAudit } from "@/server/audit";
import { defaultRetentionDays, robotHistoryRetentionDays, transcriptAccessAllowed } from "@/server/privacy/config";
import { quizRetentionDays } from "@/server/quizzes/config";
import { requireRole } from "@/server/session";

export const REQUESTS_PAGE_SIZE = 25;
const MY_IMAGES_SHOWN = 50;
const MAX_TRANSCRIPT_MESSAGES = 1000;

/**
 * One conversation of a currently enrolled student, for the class's own teacher, only where
 * transcript access is allowed (platform gate + admin's class switch). The read is written to the
 * audit log (ids only) *before* any content is loaded; if that fails, nothing is shown.
 */
export async function getTranscript(classroomId: string, sessionId: string) {
  const teacher = await requireRole("teacher");
  if (!uuidSchema.safeParse(classroomId).success || !uuidSchema.safeParse(sessionId).success) notFound();

  const [room] = await db
    .select({ id: classroom.id, name: classroom.name, transcriptAccess: classroom.transcriptAccess })
    .from(classroom)
    .where(and(eq(classroom.id, classroomId), eq(classroom.teacherId, teacher.id)));
  if (!room) notFound();
  if (!(await transcriptAccessAllowed()) || !room.transcriptAccess) return { allowed: false as const, classroom: room };

  const [session] = await db
    .select({
      id: learningSession.id,
      createdAt: learningSession.createdAt,
      studentName: user.name,
      assignmentTitle: assignment.title,
      personaConfig: personaVersion.config,
      personaVersion: personaVersion.version,
    })
    .from(learningSession)
    .innerJoin(enrollment, and(eq(enrollment.classroomId, learningSession.classroomId), eq(enrollment.studentId, learningSession.studentId)))
    .innerJoin(user, eq(user.id, learningSession.studentId))
    .leftJoin(assignment, eq(assignment.id, learningSession.assignmentId))
    .leftJoin(personaVersion, eq(personaVersion.id, learningSession.personaVersionId))
    .where(and(eq(learningSession.id, sessionId), eq(learningSession.classroomId, room.id)));
  if (!session) notFound();

  await recordAudit(db, {
    actorId: teacher.id,
    action: "transcript.view",
    targetType: "learning_session",
    targetId: session.id,
    details: { classroomId: room.id },
  });

  const messages = await db
    .select({
      id: learningMessage.id,
      role: learningMessage.role,
      content: learningMessage.content,
      emotion: learningMessage.emotion,
      inputMode: learningMessage.inputMode,
      createdAt: learningMessage.createdAt,
      imageId: studentImage.id,
      personalization: personalizationDecision.context,
      agentExplanation: agentDecision.explanation,
      agentOutcome: agentDecision.outcome,
      agentReviewVerdict: agentDecisionReview.verdict,
      agentReviewStrategy: agentDecisionReview.correctedStrategy,
    })
    .from(learningMessage)
    .leftJoin(studentImage, eq(studentImage.messageId, learningMessage.id))
    .leftJoin(personalizationDecision, eq(personalizationDecision.messageId, learningMessage.id))
    .leftJoin(agentDecision, eq(agentDecision.messageId, learningMessage.id))
    .leftJoin(agentDecisionReview, eq(agentDecisionReview.decisionId, agentDecision.id))
    .where(eq(learningMessage.sessionId, session.id))
    .orderBy(asc(learningMessage.createdAt))
    .limit(MAX_TRANSCRIPT_MESSAGES);
  // Which chunks each reply received and which it cited (snapshots; the transcript gate applies).
  const sources = messages.length
    ? await db
        .select({
          messageId: messageSource.messageId,
          label: messageSource.label,
          cited: messageSource.cited,
          title: messageSource.title,
          page: messageSource.page,
          heading: messageSource.heading,
          excerpt: messageSource.excerpt,
          resourceVersion: messageSource.resourceVersion,
        })
        .from(messageSource)
        .where(inArray(messageSource.messageId, messages.map((m) => m.id)))
        .orderBy(asc(messageSource.label))
    : [];
  const reviews = messages.length
    ? await db
        .select({ messageId: responseReview.messageId, verdict: responseReview.verdict, note: responseReview.note })
        .from(responseReview)
        .where(and(eq(responseReview.reviewerId, teacher.id), inArray(responseReview.messageId, messages.map((m) => m.id))))
    : [];
  const byMessage = new Map(reviews.map((r) => [r.messageId, r]));

  return {
    allowed: true as const,
    classroom: room,
    session: {
      id: session.id,
      createdAt: session.createdAt,
      studentName: session.studentName,
      assignmentTitle: session.assignmentTitle,
      persona: session.personaConfig
        ? `${(session.personaConfig as PersonaConfig).character.name} · sürüm ${session.personaVersion}`
        : "Varsayılan robot",
    },
    messages: messages.map(({ agentReviewVerdict, agentReviewStrategy, ...m }) => ({
      ...m,
      agentReview: agentReviewVerdict ? explainReview({ verdict: agentReviewVerdict as ReviewVerdict, correctedStrategy: agentReviewStrategy }) : null,
      review: byMessage.get(m.id) ?? null,
      sources: sources.filter((s) => s.messageId === m.id),
    })),
  };
}

/**
 * What the signed-in student has stored: per class, their recent photos, their assessment results
 * (any class, also ones they left) and their deletion requests.
 */
export async function getMyDataOverview() {
  const student = await requireRole("student");
  const [perClass, images, assessments, requests, quizzes] = await Promise.all([
    db
      .select({
        classroomId: classroom.id,
        classroomName: classroom.name,
        retentionDays: classroom.retentionDays,
        transcriptAccess: classroom.transcriptAccess,
        conversations: sql<number>`count(distinct ${learningSession.id})`.mapWith(Number),
        messages: count(learningMessage.id),
        images: count(studentImage.id),
        lastActivity: sql<Date | null>`max(${learningSession.lastMessageAt})`.mapWith((v) => (v ? new Date(v) : null)),
      })
      .from(learningSession)
      .innerJoin(classroom, eq(classroom.id, learningSession.classroomId))
      .leftJoin(learningMessage, eq(learningMessage.sessionId, learningSession.id))
      .leftJoin(studentImage, eq(studentImage.messageId, learningMessage.id))
      .where(eq(learningSession.studentId, student.id))
      .groupBy(classroom.id)
      .orderBy(asc(classroom.name)),
    // Own photos in any class, including classes the student has left (download links only).
    db
      .select({
        id: studentImage.id,
        createdAt: studentImage.createdAt,
        byteSize: studentImage.byteSize,
        width: studentImage.width,
        height: studentImage.height,
        classroomName: classroom.name,
      })
      .from(studentImage)
      .innerJoin(learningMessage, eq(learningMessage.id, studentImage.messageId))
      .innerJoin(learningSession, eq(learningSession.id, learningMessage.sessionId))
      .innerJoin(classroom, eq(classroom.id, learningSession.classroomId))
      .where(eq(learningSession.studentId, student.id))
      .orderBy(desc(studentImage.createdAt))
      .limit(MY_IMAGES_SHOWN),
    db
      .select({
        id: assessmentRecord.id,
        classroomId: assessmentRecord.classroomId,
        classroomName: classroom.name,
        title: assessmentRecord.title,
        subject: assessmentRecord.subject,
        topic: assessmentRecord.topic,
        score: assessmentRecord.score,
        maxScore: assessmentRecord.maxScore,
        date: assessmentRecord.assessmentDate,
      })
      .from(assessmentRecord)
      .innerJoin(classroom, eq(classroom.id, assessmentRecord.classroomId))
      .where(eq(assessmentRecord.studentId, student.id))
      .orderBy(asc(classroom.name), desc(assessmentRecord.assessmentDate)),
    db
      .select({
        id: deletionRequest.id,
        status: deletionRequest.status,
        createdAt: deletionRequest.createdAt,
        resolvedAt: deletionRequest.resolvedAt,
        resolution: deletionRequest.resolution,
        deletedSessions: deletionRequest.deletedSessions,
        includeAssessments: deletionRequest.includeAssessments,
        deletedAssessments: deletionRequest.deletedAssessments,
        deletedQuizAttempts: deletionRequest.deletedQuizAttempts,
        classroomName: classroom.name,
      })
      .from(deletionRequest)
      .leftJoin(classroom, eq(classroom.id, deletionRequest.classroomId))
      .where(eq(deletionRequest.studentId, student.id))
      .orderBy(desc(deletionRequest.createdAt))
      .limit(20),
    // Own mini assessment submissions per class (formative; their own retention).
    db
      .select({ classroomId: classroom.id, classroomName: classroom.name, attempts: count(quizAttempt.id) })
      .from(quizAttempt)
      .innerJoin(classroom, eq(classroom.id, quizAttempt.classroomId))
      .where(eq(quizAttempt.studentId, student.id))
      .groupBy(classroom.id)
      .orderBy(asc(classroom.name)),
  ]);
  const defaultDays = defaultRetentionDays();
  const gate = await transcriptAccessAllowed();
  return {
    classes: perClass.map((c) => ({
      ...c,
      retentionDays: c.retentionDays ?? defaultDays,
      transcriptAccess: gate && c.transcriptAccess,
    })),
    images,
    imagesShownLimit: MY_IMAGES_SHOWN,
    assessments,
    quizzes,
    quizRetentionDays: quizRetentionDays(),
    // Classes a deletion request can name: any with conversations, results or mini assessments.
    deletionScopes: [
      ...new Map([
        ...perClass.map((c) => [c.classroomId, c.classroomName] as const),
        ...assessments.map((a) => [a.classroomId, a.classroomName] as const),
        ...quizzes.map((q) => [q.classroomId, q.classroomName] as const),
      ]),
    ].map(([id, name]) => ({ id, name })),
    requests,
    pending: requests.some((r) => r.status === "pending"),
  };
}

/** Deletion requests for admins, pending first. */
export async function listDeletionRequests(pageParam?: string) {
  await requireRole("admin");
  const page = Math.max(1, Number.parseInt(pageParam ?? "1", 10) || 1);
  const [list, [{ total }]] = await Promise.all([
    db
      .select({
        id: deletionRequest.id,
        status: deletionRequest.status,
        createdAt: deletionRequest.createdAt,
        resolvedAt: deletionRequest.resolvedAt,
        resolution: deletionRequest.resolution,
        deletedSessions: deletionRequest.deletedSessions,
        includeAssessments: deletionRequest.includeAssessments,
        deletedAssessments: deletionRequest.deletedAssessments,
        studentName: user.name,
        studentEmail: user.email,
        classroomName: classroom.name,
        scoped: sql<boolean>`${deletionRequest.classroomId} is not null`,
      })
      .from(deletionRequest)
      .innerJoin(user, eq(user.id, deletionRequest.studentId))
      .leftJoin(classroom, eq(classroom.id, deletionRequest.classroomId))
      .orderBy(sql`${deletionRequest.status} <> 'pending'`, desc(deletionRequest.createdAt))
      .limit(REQUESTS_PAGE_SIZE)
      .offset((page - 1) * REQUESTS_PAGE_SIZE),
    db.select({ total: count() }).from(deletionRequest),
  ]);
  return { rows: list, page, pageCount: Math.max(1, Math.ceil(total / REQUESTS_PAGE_SIZE)) };
}

/** Retention settings and the most recent cleanup run (from the audit log; counts only). */
export async function getRetentionStatus() {
  await requireRole("admin");
  const [last] = await db
    .select({ createdAt: auditEvent.createdAt, details: auditEvent.details })
    .from(auditEvent)
    .where(eq(auditEvent.action, "retention.cleanup"))
    .orderBy(desc(auditEvent.createdAt))
    .limit(1);
  return {
    defaultDays: defaultRetentionDays(),
    robotDays: robotHistoryRetentionDays(),
    assessmentDays: defaultAssessmentRetentionDays(),
    transcriptGate: await transcriptAccessAllowed(),
    lastRun: last ?? null,
  };
}
