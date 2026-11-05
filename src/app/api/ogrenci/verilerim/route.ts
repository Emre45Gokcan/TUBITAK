import { asc, eq, inArray } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { assignment, classroom, learningMessage, learningSession, personaVersion } from "@/db/schema";
import { istanbulDate } from "@/lib/analytics";
import type { PersonaConfig } from "@/lib/persona";
import { recordAudit } from "@/server/audit";
import { assertSameOrigin } from "@/server/companion/api";
import { RobotApiError, robotErrorResponse } from "@/server/robot/api";
import { getCurrentUser } from "@/server/session";

/**
 * GET /api/ogrenci/verilerim — the signed-in student's own web robot conversations as JSON.
 * Only their own sessions (any class, including classes they have left). The audit log records
 * that an export happened and how many conversations it held, never the content.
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
            sessionId: learningMessage.sessionId,
            role: learningMessage.role,
            content: learningMessage.content,
            inputMode: learningMessage.inputMode,
            createdAt: learningMessage.createdAt,
          })
          .from(learningMessage)
          .where(inArray(learningMessage.sessionId, sessions.map((s) => s.id)))
          .orderBy(asc(learningMessage.createdAt))
      : [];

    await recordAudit(db, {
      actorId: student.id,
      action: "student_data.export",
      targetType: "student_data",
      targetId: student.id,
      details: { conversations: sessions.length },
    });

    const body = {
      exportedAt: new Date().toISOString(),
      student: { name: student.name, email: student.email },
      note: "Web robotu konuşmaların. Ses kayıtları saklanmadığı için yer almaz.",
      conversations: sessions.map((s) => ({
        startedAt: s.createdAt.toISOString(),
        classroom: s.classroomName,
        assignment: s.assignmentTitle,
        persona: s.personaConfig ? `${(s.personaConfig as PersonaConfig).character.name} (sürüm ${s.personaVersion})` : "Varsayılan robot",
        messages: messages
          .filter((m) => m.sessionId === s.id)
          .map((m) => ({ from: m.role === "user" ? "ben" : "robot", text: m.content, inputMode: m.inputMode, at: m.createdAt.toISOString() })),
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
