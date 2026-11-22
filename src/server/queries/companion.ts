import "server-only";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db } from "@/db";
import { classroom, enrollment, learningMessage, learningSession, user } from "@/db/schema";
import { uuidSchema } from "@/lib/validation";
import { webRobotEnabled } from "@/server/companion/config";
import { transcriptAccessAllowed } from "@/server/privacy/config";
import { manageableBy } from "@/server/queries/classrooms";
import { requireRole } from "@/server/session";

const SHOWN_MESSAGES = 50;

/** The student's classes, with whether the web robot is open in each. */
export async function listMyCompanionClassrooms() {
  const student = await requireRole("student");
  const rows = await db
    .select({
      id: classroom.id,
      name: classroom.name,
      teacherName: user.name,
      aiEnabled: classroom.aiEnabled,
      generalChatEnabled: classroom.generalChatEnabled,
      archivedAt: classroom.archivedAt,
    })
    .from(enrollment)
    .innerJoin(classroom, eq(classroom.id, enrollment.classroomId))
    .innerJoin(user, eq(user.id, classroom.teacherId))
    .where(eq(enrollment.studentId, student.id))
    .orderBy(sql`${classroom.archivedAt} is not null`, asc(classroom.name));
  return { featureEnabled: await webRobotEnabled(), classrooms: rows };
}

/** A class the student is enrolled in (404 otherwise) and their latest web robot conversation there. */
export async function getStudentCompanion(classroomId: string) {
  const student = await requireRole("student");
  if (!uuidSchema.safeParse(classroomId).success) notFound();

  const [row] = await db
    .select({
      id: classroom.id,
      name: classroom.name,
      teacherName: user.name,
      aiEnabled: classroom.aiEnabled,
      generalChatEnabled: classroom.generalChatEnabled,
      transcriptAccess: classroom.transcriptAccess,
      archivedAt: classroom.archivedAt,
    })
    .from(enrollment)
    .innerJoin(classroom, eq(classroom.id, enrollment.classroomId))
    .innerJoin(user, eq(user.id, classroom.teacherId))
    .where(and(eq(enrollment.studentId, student.id), eq(classroom.id, classroomId)));
  if (!row) notFound();
  // What students are told must match what teachers can actually do (platform gate + class switch).
  row.transcriptAccess = (await transcriptAccessAllowed()) && row.transcriptAccess;

  const available = (await webRobotEnabled()) && row.aiEnabled && row.generalChatEnabled && !row.archivedAt;
  if (!available) return { classroom: row, featureEnabled: await webRobotEnabled(), available, session: null };

  const [latest] = await db
    .select({ id: learningSession.id })
    .from(learningSession)
    // General chat only: assignment conversations live on their assignment's page.
    .where(
      and(
        eq(learningSession.studentId, student.id),
        eq(learningSession.classroomId, row.id),
        isNull(learningSession.assignmentId),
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
          })
          .from(learningMessage)
          .where(eq(learningMessage.sessionId, latest.id))
          .orderBy(desc(learningMessage.createdAt))
          .limit(SHOWN_MESSAGES)
      ).reverse()
    : [];

  return {
    classroom: row,
    featureEnabled: true,
    available,
    session: latest ? { id: latest.id, messages } : null,
  };
}

/** A class the teacher owns (any class for admins), for the preview page. 404 otherwise. */
export async function getCompanionPreview(classroomId: string) {
  const viewer = await requireRole("teacher", "admin");
  if (!uuidSchema.safeParse(classroomId).success) notFound();

  const [row] = await db
    .select({
      id: classroom.id,
      name: classroom.name,
      aiEnabled: classroom.aiEnabled,
      archivedAt: classroom.archivedAt,
    })
    .from(classroom)
    .where(and(eq(classroom.id, classroomId), manageableBy(viewer)));
  if (!row) notFound();
  return { viewer, classroom: row, featureEnabled: (await webRobotEnabled()) };
}
