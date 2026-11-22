import "server-only";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { classroom, enrollment, learningMessage, learningSession, studentImage } from "@/db/schema";
import { uuidSchema } from "@/lib/validation";
import { recordAudit } from "@/server/audit";
import { assertSameOrigin } from "@/server/companion/api";
import { transcriptAccessAllowed } from "@/server/privacy/config";
import { RobotApiError } from "@/server/robot/errors";
import { type CurrentUser, getCurrentUser } from "@/server/session";
import { imageStorageConfigured, imageStore } from "./config";

const NOT_FOUND = () => new RobotApiError(404, "NOT_FOUND", "Fotoğraf bulunamadı.");

/** Signed-in, active user of this site; JSON 401/403 otherwise. Not tied to the web robot switch. */
export async function requireImageViewer(request: Request): Promise<CurrentUser> {
  assertSameOrigin(request);
  const user = await getCurrentUser();
  if (!user) throw new RobotApiError(401, "UNAUTHORIZED", "Oturumunuz kapanmış. Lütfen yeniden giriş yapın.");
  if (user.status !== "active") throw new RobotApiError(403, "FORBIDDEN", "Hesabınız etkin değil.");
  return user;
}

async function findImage(imageId: string) {
  if (!uuidSchema.safeParse(imageId).success || !imageStorageConfigured()) return null;
  const [row] = await db
    .select({
      id: studentImage.id,
      storageKey: studentImage.storageKey,
      contentType: studentImage.contentType,
      createdAt: studentImage.createdAt,
      sessionId: learningSession.id,
      studentId: learningSession.studentId,
      classroomId: learningSession.classroomId,
      teacherId: classroom.teacherId,
      transcriptAccess: classroom.transcriptAccess,
      enrolled: sql<boolean>`exists (select 1 from ${enrollment} where ${enrollment.classroomId} = ${learningSession.classroomId} and ${enrollment.studentId} = ${learningSession.studentId})`,
    })
    .from(studentImage)
    .innerJoin(learningMessage, eq(learningMessage.id, studentImage.messageId))
    .innerJoin(learningSession, eq(learningSession.id, learningMessage.sessionId))
    .innerJoin(classroom, eq(classroom.id, learningSession.classroomId))
    .where(eq(studentImage.id, imageId));
  return row ?? null;
}

async function readObject(key: string) {
  const data = await imageStore().get(key);
  if (!data) throw NOT_FOUND();
  return data;
}

/**
 * A photo shown inside the app (the student's chat, a teacher's transcript). Allowed for:
 * - the student who sent it, while still enrolled in the class (leaving the class ends access
 *   here immediately; their own data download stays available, see `imageForOwnerExport`);
 * - the class's teacher, only where full transcripts are allowed (platform gate + admin's class
 *   switch) and the student is still enrolled; every such view is written to the audit log.
 * Anyone else, and anything missing, gets the same 404.
 */
export async function imageForViewer(user: CurrentUser, imageId: string) {
  const image = await findImage(imageId);
  if (!image || !image.enrolled) throw NOT_FOUND();

  if (user.role === "student" && user.id === image.studentId) {
    return { image, data: await readObject(image.storageKey) };
  }
  if (user.role === "teacher" && user.id === image.teacherId && (await transcriptAccessAllowed()) && image.transcriptAccess) {
    // Recorded before the content is read; if the audit write fails, nothing is shown.
    await recordAudit(db, {
      actorId: user.id,
      action: "transcript.image_view",
      targetType: "student_image",
      targetId: image.id,
      details: { classroomId: image.classroomId, sessionId: image.sessionId },
    });
    return { image, data: await readObject(image.storageKey) };
  }
  throw NOT_FOUND();
}

/** The student's own photo, for their data download: any class, including classes they left. */
export async function imageForOwnerExport(user: CurrentUser, imageId: string) {
  if (user.role !== "student") throw NOT_FOUND();
  const image = await findImage(imageId);
  if (!image || image.studentId !== user.id) throw NOT_FOUND();
  return { image, data: await readObject(image.storageKey) };
}

/** Headers for a private photo: never cached, never sniffed, never runs as a document. */
export function imageHeaders(contentType: string, length: number, disposition: string): HeadersInit {
  return {
    "Content-Type": contentType,
    "Content-Length": String(length),
    "Content-Disposition": disposition,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
}
