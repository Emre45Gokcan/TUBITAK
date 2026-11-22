import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db } from "@/db";
import { assignment, auditEvent, classroom, enrollment, quiz, quizAttempt, quizResponse, quizVersion, user } from "@/db/schema";
import { normalizeSupportRules } from "@/lib/assessment";
import {
  type QuizContent,
  itemStatistics,
  publishProblems,
  studentAttemptView,
  studentView,
  topicEvidence,
} from "@/lib/quiz";
import { uuidSchema } from "@/lib/validation";
import { miniAssessmentsEnabled, quizAiEnabled, quizRetentionDays } from "@/server/quizzes/config";
import { requireRole } from "@/server/session";

/**
 * Teachers see submissions only of students currently enrolled in the class. A student who left
 * keeps their records (retention and deletion apply as usual, and they stay in the student's own
 * export), but the class pages no longer show them; if the student rejoins, they show again.
 */
const ENROLLED = sql`join enrollment e on e.classroom_id = a.classroom_id and e.student_id = a.student_id`;

type QuizStatus = "draft" | "published" | "archived";
const statusOf = (q: { archivedAt: Date | null; currentVersionId: string | null }): QuizStatus =>
  q.archivedAt ? "archived" : q.currentVersionId ? "published" : "draft";

async function gates() {
  return { enabled: await miniAssessmentsEnabled(), ai: await quizAiEnabled(), retentionDays: quizRetentionDays() };
}

/** The signed-in teacher's own class, or 404. */
async function ownClassroom(teacherId: string, classroomId: string) {
  if (!uuidSchema.safeParse(classroomId).success) notFound();
  const [room] = await db
    .select({ id: classroom.id, name: classroom.name, archivedAt: classroom.archivedAt, supportRules: classroom.supportRules })
    .from(classroom)
    .where(and(eq(classroom.id, classroomId), eq(classroom.teacherId, teacherId)));
  if (!room) notFound();
  return room;
}

async function ownQuiz(teacherId: string, classroomId: string, quizId: string) {
  const room = await ownClassroom(teacherId, classroomId);
  if (!uuidSchema.safeParse(quizId).success) notFound();
  const [row] = await db.select().from(quiz).where(and(eq(quiz.id, quizId), eq(quiz.classroomId, room.id)));
  if (!row) notFound();
  return { room, quiz: row };
}

/** Every mini assessment of the teacher's class, and the class's evidence of learning by topic. */
export async function listTeacherQuizzes(classroomId: string) {
  const teacher = await requireRole("teacher");
  const room = await ownClassroom(teacher.id, classroomId);
  const rules = normalizeSupportRules(room.supportRules);

  const [quizzes, students, scored] = await Promise.all([
    db
      .select({
        id: quiz.id,
        draft: quiz.draft,
        archivedAt: quiz.archivedAt,
        currentVersionId: quiz.currentVersionId,
        draftRevision: quiz.draftRevision,
        publishedRevision: quiz.publishedRevision,
        createdAt: quiz.createdAt,
        version: quizVersion.version,
        assignmentTitle: assignment.title,
        // Current students only: a student who left the class takes their submissions out of view.
        attempts: sql<number>`(select count(*)::int from quiz_attempt a ${ENROLLED} where a.quiz_id = ${quiz.id})`,
        awaitingReview: sql<number>`(select count(*)::int from quiz_attempt a ${ENROLLED} where a.quiz_id = ${quiz.id} and a.status = 'awaiting_review')`,
      })
      .from(quiz)
      .leftJoin(quizVersion, eq(quizVersion.id, quiz.currentVersionId))
      .leftJoin(assignment, eq(assignment.id, quiz.assignmentId))
      .where(eq(quiz.classroomId, room.id))
      .orderBy(sql`${quiz.archivedAt} is not null`, desc(quiz.createdAt)),
    db
      .select({ id: user.id, name: user.name })
      .from(enrollment)
      .innerJoin(user, eq(user.id, enrollment.studentId))
      .where(eq(enrollment.classroomId, room.id))
      .orderBy(asc(user.name)),
    // Scored attempts of currently enrolled students (measured: automatic or teacher-confirmed).
    db
      .select({
        studentId: quizAttempt.studentId,
        quizId: quizAttempt.quizId,
        topic: sql<string>`${quizVersion.content}->>'topic'`,
        submittedAt: quizAttempt.submittedAt,
        finalScore: quizAttempt.finalScore,
        maxScore: quizAttempt.maxScore,
      })
      .from(quizAttempt)
      .innerJoin(quizVersion, eq(quizVersion.id, quizAttempt.versionId))
      .innerJoin(enrollment, and(eq(enrollment.classroomId, quizAttempt.classroomId), eq(enrollment.studentId, quizAttempt.studentId)))
      .where(and(eq(quizAttempt.classroomId, room.id), eq(quizAttempt.status, "scored"))),
  ]);
  const names = new Map(students.map((s) => [s.id, s.name]));
  const evidence = topicEvidence(
    scored.map((s) => ({ ...s, finalScore: s.finalScore ?? 0 })),
    rules.classMinStudents,
    rules.classBelowPercent,
  ).map((topic) => ({
    ...topic,
    perStudent: topic.perStudent.map((p) => ({ ...p, name: names.get(p.studentId) ?? "?" })).sort((a, b) => a.name.localeCompare(b.name, "tr")),
  }));

  return {
    classroom: room,
    gates: await gates(),
    rules,
    enrolled: students.length,
    quizzes: quizzes.map((q) => ({
      ...q,
      title: q.draft.title,
      topic: q.draft.topic,
      items: q.draft.items.length,
      status: statusOf(q),
      unpublishedChanges: q.currentVersionId !== null && q.publishedRevision !== q.draftRevision,
    })),
    evidence,
  };
}

/** One quiz for its teacher: draft, versions, submissions, item statistics and history. */
export async function getTeacherQuiz(classroomId: string, quizId: string) {
  const teacher = await requireRole("teacher");
  const { room, quiz: q } = await ownQuiz(teacher.id, classroomId, quizId);
  const rules = normalizeSupportRules(room.supportRules);

  const [versions, attempts, assignments, events] = await Promise.all([
    db
      .select({ id: quizVersion.id, version: quizVersion.version, createdAt: quizVersion.createdAt, content: quizVersion.content })
      .from(quizVersion)
      .where(eq(quizVersion.quizId, q.id))
      .orderBy(desc(quizVersion.version)),
    db
      .select({
        id: quizAttempt.id,
        studentName: user.name,
        studentId: quizAttempt.studentId,
        attemptNumber: quizAttempt.attemptNumber,
        status: quizAttempt.status,
        finalScore: quizAttempt.finalScore,
        autoScore: quizAttempt.autoScore,
        maxScore: quizAttempt.maxScore,
        submittedAt: quizAttempt.submittedAt,
        versionId: quizAttempt.versionId,
        aiPending: sql<number>`(select count(*)::int from quiz_response r where r.attempt_id = ${quizAttempt.id} and r.ai_score is not null and r.confirmed_at is null)`,
      })
      .from(quizAttempt)
      .innerJoin(user, eq(user.id, quizAttempt.studentId))
      // Current students only (see ENROLLED).
      .innerJoin(enrollment, and(eq(enrollment.classroomId, quizAttempt.classroomId), eq(enrollment.studentId, quizAttempt.studentId)))
      .where(eq(quizAttempt.quizId, q.id))
      .orderBy(desc(quizAttempt.submittedAt)),
    db
      .select({ id: assignment.id, title: assignment.title, archivedAt: assignment.archivedAt })
      .from(assignment)
      .where(eq(assignment.classroomId, room.id))
      .orderBy(desc(assignment.createdAt)),
    db
      .select({ id: auditEvent.id, action: auditEvent.action, details: auditEvent.details, createdAt: auditEvent.createdAt })
      .from(auditEvent)
      .where(and(eq(auditEvent.targetType, "quiz"), eq(auditEvent.targetId, q.id)))
      .orderBy(desc(auditEvent.createdAt))
      .limit(40),
  ]);

  // Item statistics of the current version (class figures only with enough students).
  const current = versions.find((v) => v.id === q.currentVersionId) ?? null;
  let statistics: ReturnType<typeof itemStatistics> | null = null;
  if (current) {
    const currentAttempts = attempts.filter((a) => a.versionId === current.id);
    const responses = currentAttempts.length
      ? await db
          .select({
            attemptId: quizResponse.attemptId,
            itemId: quizResponse.itemId,
            answer: quizResponse.answer,
            autoScore: quizResponse.autoScore,
            teacherScore: quizResponse.teacherScore,
            itemType: quizResponse.itemType,
          })
          .from(quizResponse)
          .where(inArray(quizResponse.attemptId, currentAttempts.map((a) => a.id)))
      : [];
    const studentOf = new Map(currentAttempts.map((a) => [a.id, a.studentId]));
    statistics = itemStatistics(
      current.content,
      responses.map((r) => ({
        studentId: studentOf.get(r.attemptId)!,
        itemId: r.itemId,
        answer: r.answer,
        finalScore: r.itemType === "multiple_choice" ? r.autoScore : r.teacherScore,
      })),
      rules.classMinStudents,
    );
  }

  return {
    classroom: room,
    gates: await gates(),
    rules,
    quiz: { ...q, status: statusOf(q), unpublishedChanges: q.publishedRevision !== q.draftRevision },
    problems: publishProblems(q.draft),
    versions: versions.map(({ content, ...v }) => ({ ...v, items: content.items.length })),
    currentVersion: current ? { id: current.id, version: current.version, content: current.content } : null,
    attempts,
    assignments,
    statistics,
    events,
  };
}

/** The draft exactly as students would see it (no keys, no rubric points, no model answers). */
export async function getQuizPreview(classroomId: string, quizId: string) {
  const teacher = await requireRole("teacher");
  const { room, quiz: q } = await ownQuiz(teacher.id, classroomId, quizId);
  return { classroom: room, quizId: q.id, view: studentView(q.draft), settings: q.draft.settings };
}

/** One submission for the teacher's review: the version's keys and rubric, answers, AI suggestions. */
export async function getAttemptForReview(classroomId: string, quizId: string, attemptId: string) {
  const teacher = await requireRole("teacher");
  const { room, quiz: q } = await ownQuiz(teacher.id, classroomId, quizId);
  if (!uuidSchema.safeParse(attemptId).success) notFound();
  const [row] = await db
    .select({ attempt: quizAttempt, studentName: user.name, version: quizVersion.version, content: quizVersion.content })
    .from(quizAttempt)
    .innerJoin(user, eq(user.id, quizAttempt.studentId))
    .innerJoin(quizVersion, eq(quizVersion.id, quizAttempt.versionId))
    // A former student's submission is not reachable from the class pages (see ENROLLED).
    .innerJoin(enrollment, and(eq(enrollment.classroomId, quizAttempt.classroomId), eq(enrollment.studentId, quizAttempt.studentId)))
    .where(and(eq(quizAttempt.id, attemptId), eq(quizAttempt.quizId, q.id), eq(quizAttempt.classroomId, room.id)));
  if (!row) notFound();
  const responses = await db.select().from(quizResponse).where(eq(quizResponse.attemptId, row.attempt.id));
  const byItem = new Map(responses.map((r) => [r.itemId, r]));
  return {
    classroom: room,
    quiz: { id: q.id, title: row.content.title },
    gates: await gates(),
    attempt: row.attempt,
    studentName: row.studentName,
    version: row.version,
    content: row.content as QuizContent,
    items: row.content.items.map((item) => ({ item, response: byItem.get(item.id) ?? null })),
  };
}

/** The signed-in student's class (enrolled, else 404). */
async function enrolledClassroom(studentId: string, classroomId: string) {
  if (!uuidSchema.safeParse(classroomId).success) notFound();
  const [room] = await db
    .select({ id: classroom.id, name: classroom.name, archivedAt: classroom.archivedAt })
    .from(enrollment)
    .innerJoin(classroom, eq(classroom.id, enrollment.classroomId))
    .where(and(eq(enrollment.studentId, studentId), eq(classroom.id, classroomId)));
  if (!room) notFound();
  return room;
}

/** Published mini assessments of a class the student is enrolled in (plus archived ones they took). */
export async function listStudentQuizzes(classroomId: string) {
  const student = await requireRole("student");
  const room = await enrolledClassroom(student.id, classroomId);
  if (!(await miniAssessmentsEnabled())) return { classroom: room, enabled: false, quizzes: [] };
  const mine = sql`exists (select 1 from quiz_attempt a where a.quiz_id = ${quiz.id} and a.student_id = ${student.id})`;
  const rows = await db
    .select({
      id: quiz.id,
      archivedAt: quiz.archivedAt,
      content: quizVersion.content,
      used: sql<number>`(select count(*)::int from quiz_attempt a where a.quiz_id = ${quiz.id} and a.student_id = ${student.id})`,
    })
    .from(quiz)
    .innerJoin(quizVersion, eq(quizVersion.id, quiz.currentVersionId))
    .where(and(eq(quiz.classroomId, room.id), isNotNull(quiz.currentVersionId), or(isNull(quiz.archivedAt), mine)))
    .orderBy(sql`${quiz.archivedAt} is not null`, desc(quiz.createdAt));
  return {
    classroom: room,
    enabled: true,
    quizzes: rows.map((r) => ({
      id: r.id,
      title: r.content.title,
      topic: r.content.topic,
      items: r.content.items.length,
      used: r.used,
      maxAttempts: r.content.settings.maxAttempts,
      open: !r.archivedAt && !room.archivedAt && r.used < r.content.settings.maxAttempts,
    })),
  };
}

/**
 * One quiz for the student: the questions (student view only) if they may still answer, and their
 * own attempts with results as the teacher's settings allow. Nothing else: no keys, no rubric
 * points, no model answers, no AI suggestions, no other student's data.
 */
export async function getStudentQuiz(classroomId: string, quizId: string) {
  const student = await requireRole("student");
  const room = await enrolledClassroom(student.id, classroomId);
  if (!(await miniAssessmentsEnabled()) || !uuidSchema.safeParse(quizId).success) notFound();
  const [row] = await db
    .select({ quiz, content: quizVersion.content })
    .from(quiz)
    .innerJoin(quizVersion, eq(quizVersion.id, quiz.currentVersionId))
    .where(and(eq(quiz.id, quizId), eq(quiz.classroomId, room.id)));
  if (!row) notFound();

  const attempts = await db
    .select({ attempt: quizAttempt, content: quizVersion.content })
    .from(quizAttempt)
    .innerJoin(quizVersion, eq(quizVersion.id, quizAttempt.versionId))
    .where(and(eq(quizAttempt.quizId, row.quiz.id), eq(quizAttempt.studentId, student.id)))
    .orderBy(desc(quizAttempt.attemptNumber));
  if (row.quiz.archivedAt && !attempts.length) notFound();
  const responses = attempts.length
    ? await db
        .select({
          attemptId: quizResponse.attemptId,
          itemId: quizResponse.itemId,
          answer: quizResponse.answer,
          autoScore: quizResponse.autoScore,
          teacherScore: quizResponse.teacherScore,
          teacherFeedback: quizResponse.teacherFeedback,
        })
        .from(quizResponse)
        .where(inArray(quizResponse.attemptId, attempts.map((a) => a.attempt.id)))
    : [];

  const settings = row.content.settings;
  const remaining = Math.max(0, settings.maxAttempts - attempts.length);
  const open = !row.quiz.archivedAt && !room.archivedAt && remaining > 0;
  return {
    classroom: room,
    quizId: row.quiz.id,
    versionId: row.quiz.currentVersionId!,
    title: row.content.title,
    settings: { maxAttempts: settings.maxAttempts, releaseMode: settings.releaseMode, reviewPolicy: settings.reviewPolicy },
    remaining,
    open,
    view: open ? studentView(row.content) : null,
    attempts: attempts.map(({ attempt, content }) =>
      studentAttemptView({
        content,
        settings,
        resultsReleasedAt: row.quiz.resultsReleasedAt,
        attempt,
        responses: responses.filter((r) => r.attemptId === attempt.id),
      }),
    ),
  };
}

/** Quizzes linked to an assignment: all of them for its teacher, published ones for students. */
export async function listAssignmentQuizzes(assignmentId: string, audience: "teacher" | "student") {
  const rows = await db
    .select({ id: quiz.id, draft: quiz.draft, archivedAt: quiz.archivedAt, currentVersionId: quiz.currentVersionId, title: sql<string | null>`${quizVersion.content}->>'title'` })
    .from(quiz)
    .leftJoin(quizVersion, eq(quizVersion.id, quiz.currentVersionId))
    .where(
      and(
        eq(quiz.assignmentId, assignmentId),
        audience === "student" ? and(isNotNull(quiz.currentVersionId), isNull(quiz.archivedAt)) : undefined,
      ),
    )
    .orderBy(asc(quiz.createdAt));
  if (!(await miniAssessmentsEnabled())) return [];
  return rows.map((r) => ({ id: r.id, title: audience === "student" ? (r.title ?? "") : r.draft.title, status: statusOf(r) }));
}
