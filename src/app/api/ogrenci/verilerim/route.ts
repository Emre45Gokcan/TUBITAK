import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import {
  assessmentRecord,
  assignment,
  classroom,
  learningMessage,
  learningSession,
  messageSource,
  personaVersion,
  studentImage,
  usageEvent,
} from "@/db/schema";
import { istanbulDate } from "@/lib/analytics";
import type { PersonaConfig } from "@/lib/persona";
import { recordAudit } from "@/server/audit";
import { assertSameOrigin } from "@/server/companion/api";
import { RobotApiError, robotErrorResponse } from "@/server/robot/api";
import { getCurrentUser } from "@/server/session";

/**
 * GET /api/ogrenci/verilerim — the signed-in student's own web robot conversations as JSON.
 * Only their own sessions (any class, including classes they have left). Photos are listed with
 * their facts and a download link (/api/ogrenci/verilerim/gorseller/[id], owner only). The audit
 * log records that an export happened and how many conversations and photos it held, never content.
 */
export async function GET(request: Request) {
  // Per-request only: never prerendered (the try/catch below would otherwise swallow Next's bail-out).
  await connection();
  try {
    assertSameOrigin(request);
    const student = await getCurrentUser();
    if (!student) throw new RobotApiError(401, "UNAUTHORIZED", "Oturumunuz kapanmış. Lütfen yeniden giriş yapın.");
    if (student.role !== "student" || student.status !== "active") {
      throw new RobotApiError(403, "FORBIDDEN", "Bu indirme yalnızca öğrenciler içindir.");
    }

    const sessions = await db
      .select({
        id: learningSession.id,
        createdAt: learningSession.createdAt,
        classroomName: classroom.name,
        assignmentTitle: assignment.title,
        personaConfig: personaVersion.config,
        personaVersion: personaVersion.version,
      })
      .from(learningSession)
      .innerJoin(classroom, eq(classroom.id, learningSession.classroomId))
      .leftJoin(assignment, eq(assignment.id, learningSession.assignmentId))
      .leftJoin(personaVersion, eq(personaVersion.id, learningSession.personaVersionId))
      .where(eq(learningSession.studentId, student.id))
      .orderBy(asc(learningSession.createdAt));
    const messages = sessions.length
      ? await db
          .select({
            id: learningMessage.id,
            sessionId: learningMessage.sessionId,
            role: learningMessage.role,
            content: learningMessage.content,
            inputMode: learningMessage.inputMode,
            createdAt: learningMessage.createdAt,
            image: {
              id: studentImage.id,
              contentType: studentImage.contentType,
              byteSize: studentImage.byteSize,
              width: studentImage.width,
              height: studentImage.height,
            },
          })
          .from(learningMessage)
          .leftJoin(studentImage, eq(studentImage.messageId, learningMessage.id))
          .where(inArray(learningMessage.sessionId, sessions.map((s) => s.id)))
          .orderBy(asc(learningMessage.createdAt))
      : [];

    // Sources cited under the robot's replies (title, place, excerpt; the teacher's files are not included).
    const citations = messages.length
      ? await db
          .select({
            messageId: messageSource.messageId,
            title: messageSource.title,
            page: messageSource.page,
            heading: messageSource.heading,
            excerpt: messageSource.excerpt,
          })
          .from(messageSource)
          .where(
            and(
              inArray(messageSource.messageId, messages.map((m) => m.id)),
              eq(messageSource.cited, true),
            ),
          )
          .orderBy(asc(messageSource.label))
      : [];

    // Own assessment results, every class (also classes left).
    const assessments = await db
      .select({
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
      .orderBy(asc(assessmentRecord.assessmentDate));

    // Own usage records, per day and class (counts only; no content is stored in them).
    const usage = await db
      .select({
        day: usageEvent.day,
        classroomName: classroom.name,
        messages: count(),
        voice: count(sql`case when ${usageEvent.voice} then 1 end`),
        images: count(sql`case when ${usageEvent.image} then 1 end`),
      })
      .from(usageEvent)
      .innerJoin(classroom, eq(classroom.id, usageEvent.classroomId))
      .where(and(eq(usageEvent.userId, student.id), eq(usageEvent.purpose, "student")))
      .groupBy(usageEvent.day, classroom.name)
      .orderBy(asc(usageEvent.day));

    await recordAudit(db, {
      actorId: student.id,
      action: "student_data.export",
      targetType: "student_data",
      targetId: student.id,
      details: { conversations: sessions.length, images: messages.filter((m) => m.image).length, assessments: assessments.length },
    });

    const body = {
      exportedAt: new Date().toISOString(),
      usage: usage.map((u) => ({ date: u.day, classroom: u.classroomName, messages: u.messages, voice: u.voice, images: u.images })),
      assessments: assessments.map((a) => ({
        classroom: a.classroomName,
        assessment: a.title,
        subject: a.subject,
        topic: a.topic,
        score: a.score,
        maxScore: a.maxScore,
        date: a.date,
      })),
      student: { name: student.name, email: student.email },
      note:
        "Web robotu konuşmaların. Ses kayıtları saklanmadığı için yer almaz. Gönderdiğin fotoğraflar mesajlarının yanında listelenir; her birini 'indir' bağlantısıyla (oturumun açıkken) indirebilirsin. Fotoğraflar, kaydedilirken konum ve kamera bilgilerinden arındırılmış hâlleridir.",
      conversations: sessions.map((s) => ({
        startedAt: s.createdAt.toISOString(),
        classroom: s.classroomName,
        assignment: s.assignmentTitle,
        persona: s.personaConfig ? `${(s.personaConfig as PersonaConfig).character.name} (sürüm ${s.personaVersion})` : "Varsayılan robot",
        messages: messages
          .filter((m) => m.sessionId === s.id)
          .map((m) => ({
            from: m.role === "user" ? "ben" : "robot",
            text: m.content,
            inputMode: m.inputMode,
            at: m.createdAt.toISOString(),
            photo: m.image
              ? {
                  download: `/api/ogrenci/verilerim/gorseller/${m.image.id}`,
                  contentType: m.image.contentType,
                  bytes: m.image.byteSize,
                  width: m.image.width,
                  height: m.image.height,
                }
              : null,
            ...(m.role === "assistant"
              ? {
                  sources: citations
                    .filter((c) => c.messageId === m.id)
                    .map((c) => ({ title: c.title, page: c.page, section: c.heading, excerpt: c.excerpt })),
                }
              : {}),
          })),
      })),
    };
    return new Response(JSON.stringify(body, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="verilerim-${istanbulDate(new Date())}.json"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return robotErrorResponse(error);
  }
}
