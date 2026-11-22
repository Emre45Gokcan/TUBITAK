import { COMPANION_MAX_IMAGE_BYTES, COMPANION_MAX_UPLOAD_BYTES } from "@/lib/companion-config";
import { companionTalkSchema } from "@/lib/validation";
import { resolveAssignmentForTalk } from "@/server/assignments/resolve";
import { requireCompanionImageRateLimit, requireCompanionRateLimit, resolveCompanionAccess } from "@/server/companion/access";
import { requireApiUser } from "@/server/companion/api";
import { WEB_ROBOT_CONFIG } from "@/server/companion/config";
import { companionTalk } from "@/server/companion/talk";
import { studentImagesEnabled } from "@/server/images/config";
import { processImageUpload } from "@/server/images/process";
import { withPersonalization } from "@/server/personalization/context";
import { resolvePersonalization } from "@/server/personalization/resolve";
import { resolvePreviewPersona } from "@/server/personas/resolve";
import { prepareAgentTurn } from "@/server/agent/run";
import { getSafeguardingSettings, safeguardFor } from "@/server/safeguarding/config";
import { resourcesEnabled } from "@/server/resources/storage";
import { withSourcesMode } from "@/server/robot/sources";
import { scheduleRetentionCleanup } from "@/server/privacy/retention";
import { RobotApiError, robotErrorResponse, robotJson } from "@/server/robot/api";
import type { TurnInput } from "@/server/robot/turn";
import { completeUsage, failUsage, reserveUsage } from "@/server/usage/meter";

// A voice turn with a spoken reply runs STT + LLM + TTS, as /api/robot/talk does.
export const maxDuration = 120;

// Form fields besides the recording and the photo (the preview history is the largest).
const FORM_OVERHEAD_BYTES = 128 * 1024;

/**
 * POST /api/companion/talk — the web robot, for signed-in users (Better Auth session cookie).
 * Body: multipart/form-data with `classroomId`, optional `sessionId`, `speak` ("0" | "1"), and
 * `text`, `audio` (16 kHz WAV from the browser, ≤ 30 s) and/or `image` (one JPEG, PNG or WebP
 * photo, ≤ 2 MB). Teacher previews may send `history` and `persona`, and may leave out
 * `classroomId` (persona sandbox). `assignmentId` selects assignment chat: the assignment's
 * persona version, policy and photo permission are read from the database.
 * The student and the class come from the session and the database, never from the form.
 */
export async function POST(request: Request) {
  try {
    const length = Number(request.headers.get("content-length") ?? 0);
    if (length > COMPANION_MAX_UPLOAD_BYTES + COMPANION_MAX_IMAGE_BYTES + FORM_OVERHEAD_BYTES) {
      throw new RobotApiError(413, "PAYLOAD_TOO_LARGE", "Kayıt ya da fotoğraf çok büyük.");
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

    const imageField = form.get("image");
    if (imageField !== null && !(imageField instanceof File)) {
      throw new RobotApiError(400, "INVALID_INPUT", "Fotoğraf bir dosya olarak gönderilmeli.");
    }
    const imageFile = imageField && imageField.size > 0 ? imageField : null;
    if (imageFile && imageFile.size > COMPANION_MAX_IMAGE_BYTES) {
      throw new RobotApiError(413, "PAYLOAD_TOO_LARGE", "Fotoğraf en fazla 2 MB olabilir.");
    }

    const audio = form.get("audio");
    let input: TurnInput;
    if (audio instanceof File) {
      if (audio.size > COMPANION_MAX_UPLOAD_BYTES) throw new RobotApiError(413, "PAYLOAD_TOO_LARGE", "Kayıt çok büyük.");
      input = { kind: "voice", wav: new Uint8Array(await audio.arrayBuffer()) };
    } else if (text || imageFile) {
      // A photo may come without a question.
      input = { kind: "text", text: text ?? "" };
    } else {
      throw new RobotApiError(400, "INVALID_INPUT", "Bir mesaj yazın, ses kaydı ya da fotoğraf gönderin.");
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
    if (imageFile) {
      // Photos: only in assignments whose teacher allowed them (previews of such an assignment
      // included), plus the teacher's persona sandbox. Never in general chat.
      const allowed =
        (await studentImagesEnabled()) &&
        (assigned ? assigned.imagesEnabled : access.purpose === "preview" && access.classroom === null);
      if (!allowed) {
        throw new RobotApiError(
          403,
          "IMAGES_DISABLED",
          assigned
            ? "Öğretmenin bu ödevde fotoğraf göndermeye izin vermedi."
            : "Fotoğraf yalnızca öğretmenin izin verdiği ödevlerde gönderilebilir.",
        );
      }
    }
    await requireCompanionRateLimit(access);
    if (imageFile) await requireCompanionImageRateLimit(access);
    // Judged by its contents (not its name or type), re-encoded without metadata.
    const image = imageFile ? await processImageUpload(new Uint8Array(await imageFile.arrayBuffer())) : null;
    // Results-based help: only a student's own turn, only where class and assignment opted in.
    const personalization =
      assigned && access.purpose === "student"
        ? await resolvePersonalization(user.id, access.classroom.id, assigned.personalization)
        : null;
    // Retention cleanup rides on normal traffic (at most hourly, after the response).
    scheduleRetentionCleanup();
    // Source-grounded answers: only in an assignment the teacher switched them on for, only where
    // the platform allows it; the class and assignment come from the resolved assignment row.
    const sourcesMode = assigned && (await resourcesEnabled()) && assigned.sourcesMode !== "off" ? assigned.sourcesMode : null;
    const assignmentConfig = assigned
      ? personalization
        ? withPersonalization(assigned.turnConfig, personalization.context)
        : assigned.turnConfig
      : null;
    const config = assignmentConfig
      ? sourcesMode
        ? withSourcesMode(assignmentConfig, sourcesMode)
        : assignmentConfig
      : (chosen?.turnConfig ?? WEB_ROBOT_CONFIG);

    // Teacher-supervised agent (Phase 8A): only when the platform, class and assignment switches are
    // on and the teacher configured it; otherwise null and the turn is the usual fixed-persona one.
    const agent = assigned ? await prepareAgentTurn(access, assigned) : null;
    // Safeguarding (Phase 8B): risky messages get a fixed safe reply (no AI, no agent). A record is
    // kept only for students and only under the school's approved review procedure.
    const safeguarding = await getSafeguardingSettings();

    // Recorded before the AI is called; a student turn over the class's daily budget stops here.
    const usageId = await reserveUsage(access, {
      assignmentId: assigned?.id ?? null,
      model: config.model,
      voice: input.kind === "voice" || speak,
      image: Boolean(image),
    });
    let result: Awaited<ReturnType<typeof companionTalk>>;
    try {
      result = await companionTalk(
        access,
        {
          input,
          sessionId,
          previewHistory: history,
          speak,
          assignment: assigned
            ? { id: assigned.id, revision: assigned.revision, personaVersionId: assigned.personaVersionId }
            : undefined,
          image,
          personalization,
          sources: assigned && sourcesMode ? { assignmentId: assigned.id, classroomId: assigned.classroomId } : null,
          agent,
          safeguard: safeguardFor(safeguarding),
          recordSafeguarding: access.purpose === "student" && safeguarding.review.enabled,
        },
        config,
      );
    } catch (error) {
      await failUsage(usageId);
      throw error;
    }
    await completeUsage(usageId, result.metering);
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
      imageUrl: result.imageId ? `/api/companion/images/${result.imageId}` : null,
      // True only when a reply was shaped by results (the usual context or the agent's summary).
      personalized: result.personalized,
      // Cited sources (title, page or section, short excerpt), validated against what the server
      // retrieved for this turn; null when the chat doesn't use sources. Never a file or URL.
      sources: result.sources,
      // The agent's decision and its teacher-readable explanation: previews only (it can mention
      // result ranges, which students are never shown).
      agent: access.purpose === "preview" ? result.agent : null,
      // Students only learn *that* a reply was adapted (no strategy, plan or result details).
      adapted: result.supportMode === "adaptive",
    });
  } catch (error) {
    return robotErrorResponse(error);
  }
}
