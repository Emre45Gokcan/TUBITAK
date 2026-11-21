// One conversation turn, shared by the physical robot (device token) and the web robot
// (Better Auth session). Storage and authorization stay with each caller; this module only
// runs STT → Claude → TTS. Providers are injected so tests never reach a paid API.
import { type RobotEmotion, normalizeEmotion } from "@/lib/robot-config";
import { parseWav } from "@/lib/wav";
import type { AgentRecord, SessionPlan } from "@/lib/agent";
import { RobotApiError } from "./errors";
import type { HistoryMessage, Reply, ReplyChannel, ReplyImage, ReplyInput, TokenUsage } from "./reply-format";
import { type SourceChunk, stripSourceMarkers, validateCitations } from "./sources";
import type { Speech, SpeechFormat } from "./speech";

export type SpeechLanguage = "tr" | "en";

export type TurnProviders = {
  transcribe(wav: Uint8Array, language: SpeechLanguage): Promise<string>;
  generateReply(input: ReplyInput): Promise<Reply>;
  synthesize(
    text: string,
    voice: string,
    emotion: RobotEmotion,
    format: SpeechFormat,
    language: SpeechLanguage,
  ): Promise<Speech>;
};

export type TurnInput = { kind: "voice"; wav: Uint8Array } | { kind: "text"; text: string };

export type TurnConfig = {
  channel: ReplyChannel;
  model: string;
  personality: string;
  voice: string;
  enabledEmotions: readonly RobotEmotion[];
  /** Speech-to-text and voice language; Turkish unless a persona says otherwise. */
  language?: SpeechLanguage;
};

/**
 * What the teacher-supervised agent decided for one message (Phase 8A): a persona block and
 * sources to answer with, or a fallback (personality null: the fixed persona answers exactly as it
 * would without the agent, with its usual sources and personalization).
 */
export type TurnAdaptation = {
  personality: string | null;
  sources: SourceChunk[] | null;
  record: AgentRecord;
  usedPerformance: boolean;
  /** The session plan to keep (Phase 8B; adapted student turns only). */
  plan: SessionPlan | null;
  /** The plan this turn started from: the stored plan is replaced only if it is still this one. */
  planBase?: SessionPlan | null;
};

export type TurnResult = {
  /** What the user said (voice) or typed (text). Empty when a recording had no speech. */
  transcript: string;
  reply: Reply;
  /** Null when no speech was requested. */
  speech: Speech | null;
  /**
   * Null unless the turn used sources: what the server retrieved, and what the reply cited
   * (validated against what was retrieved; `dropped` counts ids that were not).
   */
  sources: { retrieved: SourceChunk[]; cited: SourceChunk[]; dropped: number } | null;
  /** Null unless the agent ran for this turn (adapted or fell back). */
  adaptation: TurnAdaptation | null;
  /** Set when the message matched the safeguarding check and the fixed safe reply was used. */
  safeguarding: { category: string } | null;
  /** What the turn used, for usage metering (no content). */
  metering: {
    /** Null when Claude wasn't called (e.g. a silent recording). */
    tokens: TokenUsage | null;
    /** Length of the recording sent to speech-to-text, in seconds. */
    recordingSeconds: number | null;
    /** Characters turned into speech. */
    spokenChars: number | null;
  };
};

export const DIDNT_HEAR: Reply = { text: "Seni duyamadım. Tekrar söyler misin?", emotion: "neutral" };

/** Shorter recordings are treated as silence and never sent to speech-to-text. */
export const MIN_RECORDING_SECONDS = 0.3;

/** Rejects anything that isn't a WAV file of an acceptable length. */
export function checkRecording(wav: Uint8Array, maxSeconds: number) {
  const info = parseWav(wav);
  if (!info) throw new RobotApiError(400, "INVALID_AUDIO", "Ses dosyası geçerli bir WAV dosyası değil.");
  if (info.durationSeconds > maxSeconds) {
    throw new RobotApiError(413, "PAYLOAD_TOO_LARGE", `Kayıt en fazla ${maxSeconds} saniye olabilir.`);
  }
  return info;
}

export async function runTurn(
  options: {
    input: TurnInput;
    config: TurnConfig;
    /** Called only when there is something to answer, so silent recordings cost no DB read. */
    loadHistory: () => Promise<HistoryMessage[]>;
    /** Format of the spoken reply, or null for a text-only reply (no text-to-speech call). */
    speech: SpeechFormat | null;
    maxRecordingSeconds: number;
    /** Web robot: a photo sent with this message (the message may then have no text). */
    image?: ReplyImage | null;
    /**
     * Web robot assignments with sources on: finds the chunks for this message (called after
     * speech-to-text, with the history for follow-up questions). Never set for the physical robot.
     */
    retrieve?: (text: string, history: HistoryMessage[]) => Promise<SourceChunk[]>;
    /** Assignment chat with the agent on: decides how to help (after speech-to-text). Never set for the physical robot. */
    adapt?: (text: string, history: HistoryMessage[]) => Promise<TurnAdaptation>;
    /**
     * Web robot only: a risky message gets this fixed reply instead of the AI (no history, agent,
     * retrieval or model call). Never set for the physical robot.
     */
    safeguard?: (text: string) => { category: string; reply: Reply } | null;
  },
  providers: TurnProviders,
): Promise<TurnResult> {
  const { input, config } = options;
  const language = config.language ?? "tr";

  let transcript: string;
  let recordingSeconds: number | null = null;
  if (input.kind === "voice") {
    const info = checkRecording(input.wav, options.maxRecordingSeconds);
    const heard = info.durationSeconds >= MIN_RECORDING_SECONDS;
    recordingSeconds = heard ? info.durationSeconds : null;
    transcript = heard ? await providers.transcribe(input.wav, language) : "";
  } else {
    transcript = input.text.trim();
  }

  const image = options.image ?? null;
  let reply = DIDNT_HEAR;
  let sources: TurnResult["sources"] = null;
  let adaptation: TurnAdaptation | null = null;
  let safeguarding: TurnResult["safeguarding"] = null;
  const guarded = transcript && options.safeguard ? options.safeguard(transcript) : null;
  if (guarded) {
    reply = guarded.reply;
    safeguarding = { category: guarded.category };
  } else if (transcript || image) {
    const history = await options.loadHistory();
    adaptation = options.adapt ? await options.adapt(transcript, history) : null;
    const adapted = adaptation?.personality != null;
    // Adapted: sources only if the agent searched them; fallback: the usual retrieval, if any.
    const retrieved = adapted ? (adaptation!.sources ?? null) : options.retrieve ? await options.retrieve(transcript, history) : null;
    reply = await providers.generateReply({
      channel: config.channel,
      model: config.model,
      personality: adapted ? adaptation!.personality! : config.personality,
      enabledEmotions: config.enabledEmotions,
      history,
      userText: transcript,
      ...(image ? { image } : {}),
      ...(retrieved ? { sources: retrieved } : {}),
    });
    if (retrieved) {
      // Only chunks retrieved for this turn can be shown as sources; markers leave the spoken text.
      const { cited, dropped } = validateCitations(reply.sources, retrieved);
      if (dropped) console.warn(`[robot-sources] dropped ${dropped} citation id(s) that were not retrieved for this turn`);
      sources = { retrieved, cited, dropped };
      reply = { ...reply, text: stripSourceMarkers(reply.text) || reply.text };
    }
  }
  const emotion = normalizeEmotion(reply.emotion, config.enabledEmotions);
  const speech = options.speech
    ? await providers.synthesize(reply.text, config.voice, emotion, options.speech, language)
    : null;

  return {
    transcript,
    reply: { text: reply.text, emotion },
    speech,
    sources,
    adaptation,
    safeguarding,
    metering: { tokens: reply.usage ?? null, recordingSeconds, spokenChars: speech ? reply.text.length : null },
  };
}
