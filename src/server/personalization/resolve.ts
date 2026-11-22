import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { assessmentRecord } from "@/db/schema";
import { personalizationAllowed } from "@/server/assessments/config";
import { personalizationPrompt, selectContextRecords } from "./context";

export type AppliedPersonalization = { context: string; recordIds: string[] };

/**
 * One student's results that match an assignment (subject, and topic when it names one), as the
 * persona would receive them, plus the full records behind that context (for the teacher's view).
 * Only this class, only this student.
 */
export async function studentContext(classroomId: string, studentId: string, assignment: { subject: string; topic: string }) {
  const records = await db
    .select({
      id: assessmentRecord.id,
      title: assessmentRecord.title,
      subject: assessmentRecord.subject,
      topic: assessmentRecord.topic,
      date: assessmentRecord.assessmentDate,
      score: assessmentRecord.score,
      maxScore: assessmentRecord.maxScore,
    })
    .from(assessmentRecord)
    .where(
      and(
        eq(assessmentRecord.classroomId, classroomId),
        eq(assessmentRecord.studentId, studentId),
        eq(assessmentRecord.subject, assignment.subject),
      ),
    );
  const evidence = selectContextRecords(records, assignment);
  return { evidence, context: personalizationPrompt(evidence) };
}

/**
 * The context for a student's turn in an assignment, or null. Needs all three switches: the
 * platform gate, the class's switch and the assignment's mode; and at least one matching result.
 * The caller has already verified the student, enrollment and assignment from the session.
 */
export async function resolvePersonalization(
  studentId: string,
  classroomId: string,
  settings: { mode: string; classEnabled: boolean; subject: string; topic: string },
): Promise<AppliedPersonalization | null> {
  if (!(await personalizationAllowed()) || settings.mode !== "topic" || !settings.classEnabled) return null;
  const { evidence, context } = await studentContext(classroomId, studentId, settings);
  return context ? { context, recordIds: evidence.map((r) => r.id) } : null;
}
