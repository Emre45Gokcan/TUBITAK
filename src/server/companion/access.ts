import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { classroom, enrollment } from "@/db/schema";
import { COMPANION_LIMITS } from "@/lib/companion-config";
import { uuidSchema } from "@/lib/validation";
import { manageableBy } from "@/server/queries/classrooms";
import { withinRateLimits } from "@/server/rate-limit";
import { RobotApiError } from "@/server/robot/errors";
import type { CurrentUser } from "@/server/session";

/**
 * Who is talking, and in which class. "student": an enrolled student of an open class, whose
 * turns are stored. "preview": the class's teacher (or an admin) trying it out; nothing is stored.
 */
export type CompanionAccess =
  | { purpose: "student"; user: CurrentUser; classroom: { id: string; name: string } }
  /** No class: the teacher's persona sandbox (/ogretmen/personalar/onizle). */
  | { purpose: "preview"; user: CurrentUser; classroom: { id: string; name: string } | null };

const NOT_FOUND = () => new RobotApiError(404, "NOT_FOUND", "Sınıf bulunamadı.");

/**
 * Everything comes from the session and the database; the request only names the class.
 * `chat`: general chat (default robot) also needs the class's general-chat switch; assignment
 * chat needs only the class web robot switch (the assignment itself is checked separately).
 */
export async function resolveCompanionAccess(
  user: CurrentUser,
  classroomId: string | undefined,
  chat: "general" | "assignment" = "general",
): Promise<CompanionAccess> {
  if (!classroomId) {
    if (user.role === "student") throw new RobotApiError(400, "INVALID_INPUT", "Sınıf seçilmedi.");
    return { purpose: "preview", user, classroom: null };
  }
  if (!uuidSchema.safeParse(classroomId).success) throw NOT_FOUND();

  if (user.role === "student") {
    const [row] = await db
      .select({
        id: classroom.id,
        name: classroom.name,
        aiEnabled: classroom.aiEnabled,
        generalChatEnabled: classroom.generalChatEnabled,
        archivedAt: classroom.archivedAt,
      })
      .from(enrollment)
      .innerJoin(classroom, eq(classroom.id, enrollment.classroomId))
      .where(and(eq(enrollment.studentId, user.id), eq(classroom.id, classroomId)));
    if (!row) throw NOT_FOUND();
    if (row.archivedAt) throw new RobotApiError(403, "COMPANION_DISABLED", "Bu sınıf arşivlendi.");
    if (!row.aiEnabled) {
      throw new RobotApiError(403, "COMPANION_DISABLED", "Öğretmenin bu sınıf için web robotunu açmadı.");
    }
    if (chat === "general" && !row.generalChatEnabled) {
      throw new RobotApiError(
        403,
        "COMPANION_DISABLED",
        "Bu sınıfta genel sohbet kapalı. Robotla ödevlerin sayfasından çalışabilirsin.",
      );
    }
    return { purpose: "student", user, classroom: { id: row.id, name: row.name } };
  }

  // Teachers preview their own classes (admins any class), whether or not students can use it yet.
  const [row] = await db
    .select({ id: classroom.id, name: classroom.name })
    .from(classroom)
    .where(and(eq(classroom.id, classroomId), manageableBy(user)));
  if (!row) throw NOT_FOUND();
  return { purpose: "preview", user, classroom: row };
}

/** Each turn may cost an STT, a Claude and a TTS call; counts per user and per class. */
export async function requireCompanionRateLimit(access: CompanionAccess) {
  const { user } = access;
  const limits =
    access.purpose === "student"
      ? [
          { key: `companion:user:${user.id}`, max: COMPANION_LIMITS.userPer10Min, windowSeconds: 600 },
          { key: `companion:user-day:${user.id}`, max: COMPANION_LIMITS.userPerDay, windowSeconds: 86_400 },
          {
            key: `companion:class-day:${access.classroom.id}`,
            max: COMPANION_LIMITS.classroomPerDay,
            windowSeconds: 86_400,
          },
        ]
      : [
          { key: `companion:preview:${user.id}`, max: COMPANION_LIMITS.previewPer10Min, windowSeconds: 600 },
          { key: `companion:preview-day:${user.id}`, max: COMPANION_LIMITS.previewPerDay, windowSeconds: 86_400 },
        ];
  if (!(await withinRateLimits(limits))) {
    throw new RobotApiError(429, "RATE_LIMITED", "Çok fazla mesaj gönderdin. Biraz bekleyip tekrar dene.");
  }
}

/** A message with a photo costs more (image tokens, storage): separate daily caps on top of the above. */
export async function requireCompanionImageRateLimit(access: CompanionAccess) {
  const { user } = access;
  const limits =
    access.purpose === "student"
      ? [
          { key: `companion:image-day:${user.id}`, max: COMPANION_LIMITS.imagesPerUserDay, windowSeconds: 86_400 },
          {
            key: `companion:image-class-day:${access.classroom.id}`,
            max: COMPANION_LIMITS.imagesPerClassroomDay,
            windowSeconds: 86_400,
          },
        ]
      : [{ key: `companion:preview-image-day:${user.id}`, max: COMPANION_LIMITS.previewImagesPerDay, windowSeconds: 86_400 }];
  if (!(await withinRateLimits(limits))) {
    throw new RobotApiError(429, "RATE_LIMITED", "Bugün çok fazla fotoğraf gönderdin. Yarın tekrar deneyebilirsin.");
  }
}
