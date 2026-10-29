import "server-only";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { companionAudio, learningMessage, learningSession } from "@/db/schema";
import { COMPANION_MAX_RECORDING_SECONDS } from "@/lib/companion-config";
import { RobotApiError } from "@/server/robot/errors";
import { aiProviders } from "@/server/robot/providers";
import type { HistoryMessage, Reply } from "@/server/robot/reply-format";
import { type TurnConfig, type TurnInput, type TurnProviders, runTurn } from "@/server/robot/turn";
import type { CompanionAccess } from "./access";
import { WEB_ROBOT_CONFIG } from "./config";
import { cleanPreviewHistory } from "./preview-history";

const HISTORY_LIMIT = 20;
const AUDIO_TTL_MS = 10 * 60 * 1000;

export type CompanionTalkResult = {
  /** Null for teacher previews and for a turn with nothing to store (e.g. a silent recording). */
  sessionId: string | null;
  transcript: string;
  text: string;
  emotion: Reply["emotion"];
  audio: { id: string; expiresAt: Date } | null;
};

/** The student's own session in this class, or 404. A session id from another student or class never matches. */
async function ownedSessionId(access: StudentAccess, sessionId: string): Promise<string> {
  const [row] = await db
    .select({ id: learningSession.id })
    .from(learningSession)
    .where(
      and(
        eq(learningSession.id, sessionId),
        eq(learningSession.studentId, access.user.id),
        eq(learningSession.classroomId, access.classroom.id),
      ),
    );
  if (!row) throw new RobotApiError(404, "NOT_FOUND", "Konuşma bulunamadı. Yeni bir konuşma başlatın.");
  return row.id;
}

async function loadSessionHistory(sessionId: string): Promise<HistoryMessage[]> {
  const rows = await db
    .select({ role: learningMessage.role, content: learningMessage.content })
    .from(learningMessage)
    .where(eq(learningMessage.sessionId, sessionId))
    .orderBy(desc(learningMessage.createdAt))
    .limit(HISTORY_LIMIT);
  const history = rows.reverse();
  while (history[0]?.role === "assistant") history.shift();
  return history;
}

type StudentAccess = Extract<CompanionAccess, { purpose: "student" }>;

/**
 * One web robot turn. `config` is the default study robot for students (until assignments pick a
 * persona in Phase 3) or the persona a teacher previews.
 */
export async function companionTalk(
  access: CompanionAccess,
  request: { input: TurnInput; sessionId?: string; previewHistory: HistoryMessage[]; speak: boolean },
  config: TurnConfig = WEB_ROBOT_CONFIG,
  providers: TurnProviders = aiProviders,
): Promise<CompanionTalkResult> {
  const studentAccess = access.purpose === "student" ? access : null;
  const student = studentAccess !== null;
  // A preview never touches student sessions, even if the browser sends a session id.
  const existingSessionId =
    studentAccess && request.sessionId ? await ownedSessionId(studentAccess, request.sessionId) : null;

  // Expired speech is no longer downloadable; drop it.
  await db.delete(companionAudio).where(lt(companionAudio.expiresAt, sql`now()`));

  const { transcript, reply, speech } = await runTurn(
    {
      input: request.input,
      config,
      loadHistory: async () => {
        if (!student) return cleanPreviewHistory(request.previewHistory);
        return existingSessionId ? loadSessionHistory(existingSessionId) : [];
      },
      speech: request.speak ? "mp3" : null,
      maxRecordingSeconds: COMPANION_MAX_RECORDING_SECONDS,
    },
    providers,
  );

  const now = Date.now();
  let sessionId = existingSessionId;
  if (studentAccess && transcript) {
    sessionId = await db.transaction(async (tx) => {
      let id = existingSessionId;
      if (id) {
        await tx.update(learningSession).set({ lastMessageAt: new Date(now) }).where(eq(learningSession.id, id));
      } else {
        const [created] = await tx
          .insert(learningSession)
          .values({ studentId: access.user.id, classroomId: studentAccess.classroom.id, lastMessageAt: new Date(now) })
          .returning({ id: learningSession.id });
        id = created.id;
      }
      // Explicit timestamps keep the user turn ordered before the reply.
      await tx.insert(learningMessage).values([
        { sessionId: id, role: "user", content: transcript, inputMode: request.input.kind, createdAt: new Date(now) },
        { sessionId: id, role: "assistant", content: reply.text, emotion: reply.emotion, createdAt: new Date(now + 1) },
      ]);
      return id;
    });
  }

  let audio: CompanionTalkResult["audio"] = null;
  if (speech) {
    const expiresAt = new Date(now + AUDIO_TTL_MS);
    const [row] = await db
      .insert(companionAudio)
      .values({
        ownerId: access.user.id,
        sessionId: student ? sessionId : null,
        data: Buffer.from(speech.data),
        contentType: speech.contentType,
        expiresAt,
      })
      .returning({ id: companionAudio.id });
    audio = { id: row.id, expiresAt };
  }

  return { sessionId, transcript, text: reply.text, emotion: reply.emotion, audio };
}
