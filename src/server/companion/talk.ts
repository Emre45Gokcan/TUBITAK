import "server-only";
import { and, desc, eq, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  agentDecision,
  agentPlan,
  companionAudio,
  learningMessage,
  learningSession,
  messageSource,
  personalizationDecision,
  safeguardingEvent,
  studentImage,
} from "@/db/schema";
import type { CitedSource } from "@/lib/resources";
import { COMPANION_MAX_RECORDING_SECONDS } from "@/lib/companion-config";
import { imageStore } from "@/server/images/config";
import { attachPendingImage, discardPendingImage, storePendingImage } from "@/server/images/lifecycle";
import type { ProcessedImage } from "@/server/images/process";
import type { AppliedPersonalization } from "@/server/personalization/resolve";
import type { AgentTurn } from "@/server/agent/run";
import { type SourceScope, retrieveSources } from "@/server/resources/retrieve";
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
  /** The assignment changed since the student's session started, so this turn began a new one. */
  sessionRestarted: boolean;
  transcript: string;
  text: string;
  emotion: Reply["emotion"];
  audio: { id: string; expiresAt: Date } | null;
  /** The stored photo of the student's message (null for previews: their photos are never stored). */
  imageId: string | null;
  /** What the turn used (no content), for the usage meter. */
  metering: Awaited<ReturnType<typeof runTurn>>["metering"] & { model: string };
  /** Sources the reply cited (validated), for display; null when the chat doesn't use sources. */
  sources: CitedSource[] | null;
  /** The agent's decision for this turn (null when the agent didn't run). */
  agent: { outcome: "adapted" | "fallback"; strategy: string | null; explanation: string } | null;
  /** The reply was shaped by results (the usual personalization, or the agent's result summary). */
  personalized: boolean;
  /** How this reply was produced (research logging): fixed persona, adapted, fallback or safe reply. */
  supportMode: "fixed" | "adaptive" | "fallback" | "safeguard";
};

/** The assignment a student turn runs under (from the database, never from the request). */
export type SessionAssignment = { id: string; revision: number; personaVersionId: string };

/**
 * The student's own session in this class *and* chat, or 404. A session id from another student,
 * another class, general chat (when in an assignment) or another assignment never matches.
 */
async function ownedSession(access: StudentAccess, sessionId: string, assignmentId: string | null) {
  const [row] = await db
    .select({ id: learningSession.id, assignmentRevision: learningSession.assignmentRevision })
    .from(learningSession)
    .where(
      and(
        eq(learningSession.id, sessionId),
        eq(learningSession.studentId, access.user.id),
        eq(learningSession.classroomId, access.classroom.id),
        assignmentId ? eq(learningSession.assignmentId, assignmentId) : isNull(learningSession.assignmentId),
      ),
    );
  if (!row) throw new RobotApiError(404, "NOT_FOUND", "Konuşma bulunamadı. Yeni bir konuşma başlatın.");
  return row;
}

/**
 * The session's recent turns. Photos are marked on their messages; the most recent one is sent
 * again (so follow-up questions about it work) unless this turn brings a new photo.
 */
async function loadSessionHistory(sessionId: string, resendLatestImage: boolean): Promise<HistoryMessage[]> {
  const rows = await db
    .select({
      role: learningMessage.role,
      content: learningMessage.content,
      imageKey: studentImage.storageKey,
      width: studentImage.width,
      height: studentImage.height,
    })
    .from(learningMessage)
    .leftJoin(studentImage, eq(studentImage.messageId, learningMessage.id))
    .where(eq(learningMessage.sessionId, sessionId))
    .orderBy(desc(learningMessage.createdAt))
    .limit(HISTORY_LIMIT);
  const latestImageKey = resendLatestImage ? rows.find((r) => r.imageKey)?.imageKey : undefined;
  const latestImage = latestImageKey ? await imageStore().get(latestImageKey).catch(() => null) : null;
  const history: HistoryMessage[] = rows.reverse().map(({ role, content, imageKey, width, height }) => {
    if (!imageKey) return { role, content };
    if (imageKey === latestImageKey && latestImage) {
      return { role, content, image: { data: latestImage, mediaType: "image/jpeg", width: width ?? undefined, height: height ?? undefined } };
    }
    return { role, content, hadImage: true };
  });
  while (history[0]?.role === "assistant") history.shift();
  return history;
}

type StudentAccess = Extract<CompanionAccess, { purpose: "student" }>;

async function storeImageOrFail(image: ProcessedImage) {
  try {
    return await storePendingImage(image);
  } catch (error) {
    console.error("[images] could not store a photo", error);
    throw new RobotApiError(503, "INTERNAL", "Fotoğraf şu an kaydedilemedi. Biraz sonra tekrar dene.");
  }
}

/**
 * One web robot turn. `config` is the default study robot (students' general chat), the assignment's
 * persona version with its policy (`request.assignment`), or the persona a teacher previews.
 */
export async function companionTalk(
  access: CompanionAccess,
  request: {
    input: TurnInput;
    sessionId?: string;
    previewHistory: HistoryMessage[];
    speak: boolean;
    /** Student assignment chat only; general chat and previews leave it out. */
    assignment?: SessionAssignment;
    /** A photo already validated and cleaned (processImageUpload), and allowed for this chat. */
    image?: ProcessedImage | null;
    /**
     * Student assignment chat only: the results context already in `config`. Recorded with the
     * reply (which records, exactly what was sent) so the teacher can see why.
     */
    personalization?: AppliedPersonalization | null;
    /**
     * Assignment chat with sources on (student or teacher preview): where retrieval may look,
     * from the resolved assignment. Previews retrieve too but store nothing.
     */
    sources?: SourceScope | null;
    /**
     * Teacher-supervised agent for this assignment turn (student or preview), when every switch is
     * on and the teacher configured it. Previews run it but store nothing.
     */
    agent?: AgentTurn | null;
    /** Web robot safeguarding check (fixed safe reply for risky messages). */
    safeguard?: (text: string) => { category: string; reply: Reply } | null;
    /** Store a safeguarding record (only when the school's review procedure is configured and approved). */
    recordSafeguarding?: boolean;
  },
  config: TurnConfig = WEB_ROBOT_CONFIG,
  providers: TurnProviders = aiProviders,
): Promise<CompanionTalkResult> {
  const studentAccess = access.purpose === "student" ? access : null;
  const student = studentAccess !== null;
  const assigned = studentAccess ? (request.assignment ?? null) : null;
  // A preview never touches student sessions, even if the browser sends a session id.
  const owned =
    studentAccess && request.sessionId ? await ownedSession(studentAccess, request.sessionId, assigned?.id ?? null) : null;
  // One session = one assignment revision: after the teacher's edit, the next turn starts afresh.
  const sessionRestarted = Boolean(owned && assigned && owned.assignmentRevision !== assigned.revision);
  const existingSessionId = owned && !sessionRestarted ? owned.id : null;

  // Expired speech is no longer downloadable; drop it.
  await db.delete(companionAudio).where(lt(companionAudio.expiresAt, sql`now()`));

  const image = request.image ?? null;
  // Only students' photos are kept (with their message). A preview photo goes to the AI and is gone.
  const pendingKey = studentAccess && image ? await storeImageOrFail(image) : null;

  let turn: Awaited<ReturnType<typeof runTurn>>;
  let sessionId = existingSessionId;
  let imageId: string | null = null;
  let supportMode: CompanionTalkResult["supportMode"] = "fixed";
  let now = Date.now();
  try {
    turn = await runTurn(
      {
        input: request.input,
        config,
        loadHistory: async () => {
          if (!student) return cleanPreviewHistory(request.previewHistory);
          return existingSessionId ? loadSessionHistory(existingSessionId, !image) : [];
        },
        speech: request.speak ? "mp3" : null,
        maxRecordingSeconds: COMPANION_MAX_RECORDING_SECONDS,
        image: image ? { data: image.data, mediaType: image.contentType, width: image.width, height: image.height } : null,
        retrieve: request.sources ? (text, history) => retrieveSources(request.sources!, text, history) : undefined,
        adapt: request.agent ? (text, history) => request.agent!.adapt(text, history, existingSessionId) : undefined,
        safeguard: request.safeguard,
      },
      providers,
    );
    now = Date.now();

    const { transcript, reply } = turn;
    supportMode = turn.safeguarding ? "safeguard" : turn.adaptation ? (turn.adaptation.personality != null ? "adaptive" : "fallback") : "fixed";
    if (studentAccess && (transcript || image)) {
      const saved = await db.transaction(async (tx) => {
        let id = existingSessionId;
        if (id) {
          await tx.update(learningSession).set({ lastMessageAt: new Date(now) }).where(eq(learningSession.id, id));
        } else {
          const [created] = await tx
            .insert(learningSession)
            .values({
              studentId: access.user.id,
              classroomId: studentAccess.classroom.id,
              assignmentId: assigned?.id ?? null,
              personaVersionId: assigned?.personaVersionId ?? null,
              assignmentRevision: assigned?.revision ?? null,
              lastMessageAt: new Date(now),
            })
            .returning({ id: learningSession.id });
          id = created.id;
        }
        // Explicit timestamps keep the user turn ordered before the reply.
        const rows = await tx
          .insert(learningMessage)
          .values([
            { sessionId: id, role: "user", content: transcript, inputMode: request.input.kind, createdAt: new Date(now) },
            { sessionId: id, role: "assistant", content: reply.text, emotion: reply.emotion, supportMode, createdAt: new Date(now + 1) },
          ])
          .returning({ id: learningMessage.id, role: learningMessage.role });
        const said = rows.find((r) => r.role === "user")!;
        const attached = pendingKey && image ? await attachPendingImage(tx, said.id, pendingKey, image) : null;
        const replyId = rows.find((r) => r.role === "assistant")!.id;
        const adapted = turn.adaptation?.personality != null;
        if (turn.safeguarding && request.recordSafeguarding) {
          // Only under the school's approved review procedure: the category, not the message.
          await tx.insert(safeguardingEvent).values({
            messageId: said.id,
            classroomId: studentAccess.classroom.id,
            studentId: access.user.id,
            category: turn.safeguarding.category,
          });
        }
        if (assigned && turn.adaptation?.plan) {
          // The session's plan (strategy codes and step states only), kept with the session. It is
          // replaced only if it is still the plan this turn started from, so a teacher's rejection
          // or correction made while the turn was running is never overwritten.
          const base = turn.adaptation.planBase ?? null;
          const insert = tx.insert(agentPlan).values({
            sessionId: id,
            classroomId: studentAccess.classroom.id,
            assignmentId: assigned.id,
            studentId: access.user.id,
            personaVersionId: assigned.personaVersionId,
            assignmentRevision: assigned.revision,
            plan: turn.adaptation.plan,
          });
          await (base
            ? insert.onConflictDoUpdate({
                target: agentPlan.sessionId,
                set: { plan: turn.adaptation.plan, updatedAt: new Date() },
                setWhere: sql`${agentPlan.plan} = ${JSON.stringify(base)}::jsonb`,
              })
            : insert.onConflictDoNothing({ target: agentPlan.sessionId }));
        }
        if (assigned && turn.adaptation) {
          // Codes, counts and server summaries only; deleted with the message.
          const { record } = turn.adaptation;
          await tx.insert(agentDecision).values({
            messageId: replyId,
            classroomId: studentAccess.classroom.id,
            assignmentId: assigned.id,
            studentId: access.user.id,
            outcome: record.outcome,
            fallbackReason: record.fallbackReason,
            strategy: record.strategy,
            rationale: record.rationale,
            steps: record.steps,
            explanation: record.explanation.slice(0, 2000),
            planner: record.planner,
            model: record.model,
            durationMs: record.durationMs,
            plan: record.plan ?? null,
            runTokens: record.usage?.tokens ?? null,
            runCostUsd: record.usage?.costUsd ?? null,
          });
        }
        // The usual results context was used only when the agent didn't adapt the reply.
        if (assigned && request.personalization && !adapted) {
          await tx.insert(personalizationDecision).values({
            messageId: replyId,
            assignmentId: assigned.id,
            recordIds: request.personalization.recordIds,
            context: request.personalization.context,
          });
        }
        if (turn.sources?.retrieved.length) {
          // What was retrieved and what the reply cited (snapshots: title, place, short excerpt).
          const cited = new Set(turn.sources.cited.map((c) => c.id));
          await tx.insert(messageSource).values(
            turn.sources.retrieved.map((chunk) => ({
              messageId: replyId,
              resourceId: chunk.resourceId,
              label: chunk.id,
              cited: cited.has(chunk.id),
              resourceVersion: chunk.resourceVersion,
              title: chunk.title,
              page: chunk.page,
              heading: chunk.heading,
              excerpt: chunk.excerpt.slice(0, 400),
            })),
          );
        }
        return { id, imageId: attached };
      });
      sessionId = saved.id;
      imageId = saved.imageId;
    }
  } catch (error) {
    if (pendingKey) await discardPendingImage(pendingKey);
    throw error;
  }
  const { transcript, reply, speech } = turn;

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

  return {
    sessionId,
    sessionRestarted,
    transcript,
    text: reply.text,
    emotion: reply.emotion,
    audio,
    imageId,
    metering: { ...turn.metering, model: config.model },
    sources: turn.sources
      ? turn.sources.cited.map(({ id, title, page, heading, excerpt }) => ({ label: id, title, page, heading, excerpt }))
      : null,
    agent: turn.adaptation
      ? { outcome: turn.adaptation.record.outcome, strategy: turn.adaptation.record.strategy, explanation: turn.adaptation.record.explanation }
      : null,
    personalized:
      turn.adaptation?.personality != null
        ? turn.adaptation.usedPerformance
        : Boolean(request.personalization && !turn.safeguarding && (turn.transcript || image)),
    supportMode,
  };
}
