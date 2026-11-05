import { COMPANION_MAX_UPLOAD_BYTES } from "@/lib/companion-config";
import { companionTalkSchema } from "@/lib/validation";
import { resolveAssignmentForTalk } from "@/server/assignments/resolve";
import { requireCompanionRateLimit, resolveCompanionAccess } from "@/server/companion/access";
import { requireApiUser } from "@/server/companion/api";
import { WEB_ROBOT_CONFIG } from "@/server/companion/config";
import { companionTalk } from "@/server/companion/talk";
import { resolvePreviewPersona } from "@/server/personas/resolve";
import { scheduleRetentionCleanup } from "@/server/privacy/retention";
import { RobotApiError, robotErrorResponse, robotJson } from "@/server/robot/api";
import type { TurnInput } from "@/server/robot/turn";

// A voice turn with a spoken reply runs STT + LLM + TTS, as /api/robot/talk does.
export const maxDuration = 120;

// Form fields besides the recording (the preview history is the largest).
const FORM_OVERHEAD_BYTES = 128 * 1024;

/**
 * POST /api/companion/talk — the web robot, for signed-in users (Better Auth session cookie).
 * Body: multipart/form-data with `classroomId`, optional `sessionId`, `speak` ("0" | "1"), and
 * either `text` or `audio` (16 kHz WAV from the browser, ≤ 30 s). Teacher previews may send `history`
 * and `persona`, and may leave out `classroomId` (persona sandbox). `assignmentId` selects assignment
 * chat: the assignment's persona version and policy are read from the database.
 * The student and the class come from the session and the database, never from the form.
 */
export async function POST(request: Request) {
  try {
    const length = Number(request.headers.get("content-length") ?? 0);
    if (length > COMPANION_MAX_UPLOAD_BYTES + FORM_OVERHEAD_BYTES) {
      throw new RobotApiError(413, "PAYLOAD_TOO_LARGE", "Kayıt çok büyük.");
    }

    const user = await requireApiUser(request);
    const form = await request.formData().catch(() => null);
    if (!form) throw new RobotApiError(400, "INVALID_INPUT", "İstek okunamadı.");

    const parsed = companionTalkSchema.safeParse({
      classroomId: form.get("classroomId") ?? undefined,
      sessionId: form.get("sessionId") ?? undefined,
      persona: form.get("persona") ?? undefined,
      assignmentId: form.get("assignmentId") ?? undefined,
      text: form.get("text") ?? undefined,
      speak: form.get("speak") ?? undefined,
      history: form.get("history") ?? undefined,
    });
    if (!parsed.success) {
      throw new RobotApiError(400, "INVALID_INPUT", parsed.error.issues[0]?.message ?? "Geçersiz istek.");
    }
    const { classroomId, sessionId, persona, assignmentId, text, speak, history } = parsed.data;

    const audio = form.get("audio");
    let input: TurnInput;
    if (audio instanceof File) {
      if (audio.size > COMPANION_MAX_UPLOAD_BYTES) throw new RobotApiError(413, "PAYLOAD_TOO_LARGE", "Kayıt çok büyük.");
      input = { kind: "voice", wav: new Uint8Array(await audio.arrayBuffer()) };
    } else if (text) {
      input = { kind: "text", text };
    } else {
      throw new RobotApiError(400, "INVALID_INPUT", "Bir mesaj yazın ya da ses kaydı gönderin.");
    }

    const access = await resolveCompanionAccess(user, classroomId, assignmentId ? "assignment" : "general");
    // Students never choose a persona: general chat uses the default robot, an assignment its own.
    if (access.purpose === "student" && persona) {
      throw new RobotApiError(403, "FORBIDDEN", "Öğrenciler persona seçemez.");
    }
    if (assignmentId && persona) {
      throw new RobotApiError(400, "INVALID_INPUT", "Bir ödevde persona seçilemez; ödevin personası kullanılır.");
    }
    const assigned = assignmentId ? await resolveAssignmentForTalk(access, assignmentId) : null;
    const chosen = !assigned && access.purpose === "preview" ? await resolvePreviewPersona(user, persona) : null;
    await requireCompanionRateLimit(access);
    // Retention cleanup rides on normal traffic (at most hourly, after the response).
    scheduleRetentionCleanup();

    const result = await companionTalk(
      access,
      {
        input,
        sessionId,
        previewHistory: history,
        speak,
        assignment: assigned
          ? { id: assigned.id, revision: assigned.revision, personaVersionId: assigned.personaVersionId }
          : undefined,
      },
      assigned?.turnConfig ?? chosen?.turnConfig ?? WEB_ROBOT_CONFIG,
    );
    return robotJson({
      success: true,
      preview: access.purpose === "preview",
      assignmentId: assigned?.id ?? null,
      persona: assigned?.personaLabel ?? chosen?.label ?? null,
      sessionRestarted: result.sessionRestarted,
      sessionId: result.sessionId,
      transcript: result.transcript,
      text: result.text,
      emotion: result.emotion,
      audioUrl: result.audio ? `/api/companion/audio/${result.audio.id}` : null,
      audioExpiresAt: result.audio?.expiresAt.toISOString() ?? null,
    });
  } catch (error) {
    return robotErrorResponse(error);
  }
}
