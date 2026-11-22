import "server-only";
import { and, asc, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db } from "@/db";
import {
  assessmentCorrection,
  assessmentImport,
  assessmentRecord,
  assignment,
  classroom,
  enrollment,
  user,
} from "@/db/schema";
import { type SupportRules, normalizeSupportRules, textKey } from "@/lib/assessment";
import { uuidSchema } from "@/lib/validation";
import { assessmentsEnabled, defaultAssessmentRetentionDays, personalizationAllowed } from "@/server/assessments/config";
import { type ResultRow, summarizeTopics, supportSuggestions } from "@/server/assessments/insights";
import { studentContext } from "@/server/personalization/resolve";
import { requireRole } from "@/server/session";

const IMPORTS_SHOWN = 20;

/**
 * The signed-in teacher's own class, or 404. Assessment data is for the class's teacher only
 * (not other teachers, not admins), like transcripts.
 */
async function ownClassroom(classroomId: string) {
  const teacher = await requireRole("teacher");
  if (!uuidSchema.safeParse(classroomId).success) notFound();
  const [row] = await db
    .select({
      id: classroom.id,
      name: classroom.name,
      archivedAt: classroom.archivedAt,
      personalizationEnabled: classroom.personalizationEnabled,
      assessmentRetentionDays: classroom.assessmentRetentionDays,
      supportRules: classroom.supportRules,
    })
    .from(classroom)
    .where(and(eq(classroom.id, classroomId), eq(classroom.teacherId, teacher.id)));
  if (!row) notFound();
  return { teacher, classroom: row, rules: normalizeSupportRules(row.supportRules) };
}

/** Results of currently enrolled students (students who left are not shown or used). */
async function classResults(classroomId: string, studentId?: string): Promise<ResultRow[]> {
  return db
    .select({
      id: assessmentRecord.id,
      studentId: assessmentRecord.studentId,
      studentName: user.name,
      title: assessmentRecord.title,
      subject: assessmentRecord.subject,
      topic: assessmentRecord.topic,
      score: assessmentRecord.score,
      maxScore: assessmentRecord.maxScore,
      date: assessmentRecord.assessmentDate,
    })
    .from(assessmentRecord)
    .innerJoin(
      enrollment,
      and(eq(enrollment.classroomId, assessmentRecord.classroomId), eq(enrollment.studentId, assessmentRecord.studentId)),
    )
    .innerJoin(user, eq(user.id, assessmentRecord.studentId))
    .where(and(eq(assessmentRecord.classroomId, classroomId), studentId ? eq(assessmentRecord.studentId, studentId) : undefined))
    .orderBy(asc(assessmentRecord.assessmentDate), asc(assessmentRecord.title));
}

/** Enrolled students, by name. */
async function classRoster(classroomId: string) {
  return db
    .select({ id: user.id, name: user.name })
    .from(enrollment)
    .innerJoin(user, eq(user.id, enrollment.studentId))
    .where(eq(enrollment.classroomId, classroomId))
    .orderBy(asc(user.name));
}

/** The class's results page: measured results, rule-based suggestions with evidence, imports. */
export async function getAssessmentOverview(classroomId: string, filter: { subject?: string } = {}) {
  const { classroom: room, rules } = await ownClassroom(classroomId);
  const [all, students, imports, assignments] = await Promise.all([
    classResults(room.id),
    classRoster(room.id),
    db
      .select({
        id: assessmentImport.id,
        fileName: assessmentImport.fileName,
        fileType: assessmentImport.fileType,
        status: assessmentImport.status,
        dataRows: assessmentImport.dataRows,
        validRows: assessmentImport.validRows,
        errorRows: assessmentImport.errorRows,
        insertedCount: assessmentImport.insertedCount,
        skippedCount: assessmentImport.skippedCount,
        revertedCount: assessmentImport.revertedCount,
        createdAt: assessmentImport.createdAt,
      })
      .from(assessmentImport)
      .where(eq(assessmentImport.classroomId, room.id))
      .orderBy(desc(assessmentImport.createdAt))
      .limit(IMPORTS_SHOWN),
    db
      .select({ id: assignment.id, title: assignment.title, subject: assignment.subject, topic: assignment.topic })
      .from(assignment)
      .where(and(eq(assignment.classroomId, room.id), eq(assignment.personalization, "topic")))
      .orderBy(asc(assignment.title)),
  ]);
  const subjects = [...new Set(all.map((r) => r.subject))].sort();
  const results = filter.subject && subjects.includes(filter.subject) ? all.filter((r) => r.subject === filter.subject) : all;

  const perStudent = new Map<string, { results: number; latest: string }>();
  for (const r of all) {
    const entry = perStudent.get(r.studentId);
    perStudent.set(r.studentId, { results: (entry?.results ?? 0) + 1, latest: !entry || r.date > entry.latest ? r.date : entry.latest });
  }

  return {
    classroom: room,
    enabled: await assessmentsEnabled(),
    personalizationGate: await personalizationAllowed(),
    retentionDays: room.assessmentRetentionDays ?? defaultAssessmentRetentionDays(),
    subjects,
    subject: results === all ? null : filter.subject!,
    resultCount: results.length,
    topics: summarizeTopics(results),
    rules,
    suggestions: supportSuggestions(results, rules),
    students: students.map((s) => ({ ...s, results: perStudent.get(s.id)?.results ?? 0, latest: perStudent.get(s.id)?.latest ?? null })),
    imports,
    personalizedAssignments: assignments,
  };
}

/** One import of the teacher's own class: its preview (while open) or its outcome. */
export async function getAssessmentImport(classroomId: string, importId: string) {
  const { classroom: room } = await ownClassroom(classroomId);
  if (!uuidSchema.safeParse(importId).success) notFound();
  const [row] = await db
    .select()
    .from(assessmentImport)
    .where(and(eq(assessmentImport.id, importId), eq(assessmentImport.classroomId, room.id)));
  if (!row) notFound();

  const names = new Map((await classRoster(room.id)).map((s) => [s.id, s.name]));
  const [sameFile] = await db
    .select({ id: assessmentImport.id, completedAt: assessmentImport.completedAt })
    .from(assessmentImport)
    .where(
      and(
        eq(assessmentImport.classroomId, room.id),
        eq(assessmentImport.contentHash, row.contentHash),
        eq(assessmentImport.status, "completed"),
        isNotNull(assessmentImport.completedAt),
      ),
    )
    .orderBy(desc(assessmentImport.completedAt))
    .limit(1);
  const preview = row.preview
    ? {
        ...row.preview,
        rows: row.preview.rows.map((r) => ({ ...r, studentName: names.get(r.studentId) ?? null })),
      }
    : null;
  const { preview: _omit, ...meta } = row;
  void _omit;
  return {
    classroom: room,
    import: meta,
    preview,
    expired: row.status === "preview" && row.expiresAt.getTime() < Date.now(),
    sameFileImportedAt: sameFile && sameFile.id !== row.id ? sameFile.completedAt : null,
  };
}

/**
 * One enrolled student's results in the teacher's own class: by subject and topic, with each
 * record's correction history, the rule-based suggestions for this student, and what each
 * personalized assignment would send to the AI for them.
 */
export async function getStudentAssessmentProfile(classroomId: string, studentId: string) {
  const { classroom: room, rules } = await ownClassroom(classroomId);
  const [student] = await db
    .select({ id: user.id, name: user.name })
    .from(enrollment)
    .innerJoin(user, eq(user.id, enrollment.studentId))
    .where(and(eq(enrollment.classroomId, room.id), eq(enrollment.studentId, studentId)));
  if (!student) notFound();

  const results = await classResults(room.id, student.id);
  const corrections = results.length
    ? await db
        .select({
          recordId: assessmentCorrection.recordId,
          changes: assessmentCorrection.changes,
          reason: assessmentCorrection.reason,
          createdAt: assessmentCorrection.createdAt,
        })
        .from(assessmentCorrection)
        .where(inArray(assessmentCorrection.recordId, results.map((r) => r.id)))
        .orderBy(desc(assessmentCorrection.createdAt))
    : [];
  const [revisions, assignments] = await Promise.all([
    results.length
      ? db
          .select({ id: assessmentRecord.id, revision: assessmentRecord.revision, importId: assessmentRecord.importId })
          .from(assessmentRecord)
          .where(inArray(assessmentRecord.id, results.map((r) => r.id)))
      : [],
    db
      .select({ id: assignment.id, title: assignment.title, subject: assignment.subject, topic: assignment.topic })
      .from(assignment)
      .where(and(eq(assignment.classroomId, room.id), eq(assignment.personalization, "topic")))
      .orderBy(asc(assignment.title)),
  ]);
  const meta = new Map(revisions.map((r) => [r.id, r]));
  const history = new Map<string, typeof corrections>();
  for (const c of corrections) history.set(c.recordId, [...(history.get(c.recordId) ?? []), c]);

  const groups = new Map<string, { subject: string; topic: string; records: typeof results }>();
  for (const r of results) {
    const key = `${r.subject}|${textKey(r.topic)}`;
    const group = groups.get(key) ?? { subject: r.subject, topic: r.topic, records: [] };
    group.records.push(r);
    group.topic = r.topic;
    groups.set(key, group);
  }

  return {
    classroom: room,
    student,
    personalizationGate: await personalizationAllowed(),
    topics: [...groups.values()]
      .sort((a, b) => a.subject.localeCompare(b.subject) || a.topic.localeCompare(b.topic, "tr"))
      .map((g) => ({
        ...g,
        records: g.records.map((r) => ({
          ...r,
          revision: meta.get(r.id)?.revision ?? 1,
          fromImport: Boolean(meta.get(r.id)?.importId),
          corrections: history.get(r.id) ?? [],
        })),
      })),
    suggestions: supportSuggestions(results, rules),
    contexts: await Promise.all(
      assignments.map(async (a) => ({ assignment: a, ...(await studentContext(room.id, student.id, a)) })),
    ),
  };
}

/**
 * For an assignment's page: whether results-based help is effective, and (for one chosen enrolled
 * student) exactly what context the persona would receive and which records it comes from.
 */
export async function getPersonalizationPreview(
  classroomId: string,
  a: { subject: string; topic: string; personalization: string },
  studentId?: string,
) {
  const { classroom: room } = await ownClassroom(classroomId);
  const students = await classRoster(room.id);
  const chosen = students.find((s) => s.id === studentId) ?? null;
  return {
    gate: await personalizationAllowed(),
    classEnabled: room.personalizationEnabled,
    mode: a.personalization,
    students,
    student: chosen,
    preview: chosen ? await studentContext(room.id, chosen.id, a) : null,
  };
}

/**
 * Support suggestions for a class by its rules, for the control center. No access check here:
 * the caller has already verified the class's teacher.
 */
export async function classSupportSuggestions(classroomId: string, rules: SupportRules) {
  const results = await classResults(classroomId);
  return { results: results.length, suggestions: supportSuggestions(results, rules) };
}
