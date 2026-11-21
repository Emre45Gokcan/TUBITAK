import "server-only";
import { desc, eq, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { robotAudio, robotMessage } from "@/db/schema";
import { ROBOT_MAX_RECORDING_SECONDS } from "@/lib/robot-config";
import type { Robot } from "./api";
import type { HistoryMessage, Reply } from "./conversation";
import { aiProviders } from "./providers";
import { type TurnProviders, runTurn } from "./turn";

const HISTORY_LIMIT = 20;
const AUDIO_TTL_MS = 10 * 60 * 1000;

async function loadHistory(robotId: string): Promise<HistoryMessage[]> {
  const rows = await db
    .select({ role: robotMessage.role, content: robotMessage.content })
    .from(robotMessage)
    .where(eq(robotMessage.robotId, robotId))
    .orderBy(desc(robotMessage.createdAt))
    .limit(HISTORY_LIMIT);
  const history = rows.reverse();
  // The Messages API needs the conversation to start with a user turn.
  while (history[0]?.role === "assistant") history.shift();
  return history;
}

export type TalkResult = {
  transcript: string;
  text: string;
  emotion: Reply["emotion"];
  audioId: string;
  audioExpiresAt: Date;
};

/** One push-to-talk turn: WAV in → transcript → reply + emotion → speech stored for download. */
export async function talk(robot: Robot, wav: Uint8Array, providers: TurnProviders = aiProviders): Promise<TalkResult> {
  // Expired speech from earlier turns is no longer downloadable; drop it.
  await db.delete(robotAudio).where(lt(robotAudio.expiresAt, sql`now()`));

  const { transcript, reply, speech } = await runTurn(
    {
      input: { kind: "voice", wav },
      config: {
        channel: "robot",
        model: robot.model,
        personality: robot.personality,
        voice: robot.voice,
        enabledEmotions: robot.enabledEmotions,
      },
      loadHistory: async () => (robot.memoryEnabled ? loadHistory(robot.id) : []),
      speech: "wav",
      maxRecordingSeconds: ROBOT_MAX_RECORDING_SECONDS,
    },
    providers,
  );

  const now = Date.now();
  const audioExpiresAt = new Date(now + AUDIO_TTL_MS);
  const [audio] = await db
    .insert(robotAudio)
    .values({
      robotId: robot.id,
      data: Buffer.from(speech!.data),
      contentType: speech!.contentType,
      expiresAt: audioExpiresAt,
    })
    .returning({ id: robotAudio.id });

  if (robot.memoryEnabled && transcript) {
    // Explicit timestamps keep the user turn ordered before the reply.
    await db.insert(robotMessage).values([
      { robotId: robot.id, role: "user", content: transcript, createdAt: new Date(now) },
      { robotId: robot.id, role: "assistant", content: reply.text, emotion: reply.emotion, createdAt: new Date(now + 1) },
    ]);
  }

  return { transcript, text: reply.text, emotion: reply.emotion, audioId: audio.id, audioExpiresAt };
}
