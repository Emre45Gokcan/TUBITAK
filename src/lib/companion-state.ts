// Web robot screen states: hazır → dinliyor → düşünüyor → konuşuyor → hazır.
// A pure reducer, so every transition is unit-tested.
import type { RobotEmotion } from "@/lib/robot-config";

export type CompanionPhase = "idle" | "listening" | "thinking" | "speaking";
export type CompanionNotice = { tone: "error" | "info"; message: string } | null;
export type CompanionState = { phase: CompanionPhase; emotion: RobotEmotion; notice: CompanionNotice };

export type CompanionEvent =
  | { type: "listen" }
  | { type: "send" }
  | { type: "cancel" }
  | { type: "reply"; emotion: RobotEmotion; speaking: boolean }
  /** Replaying an earlier spoken reply. */
  | { type: "play"; emotion: RobotEmotion }
  | { type: "speechEnded" }
  /** The page was hidden or left: microphone and speech are stopped. */
  | { type: "reset" }
  | { type: "fail"; message: string }
  | { type: "info"; message: string }
  | { type: "dismiss" };

export const initialCompanionState: CompanionState = { phase: "idle", emotion: "neutral", notice: null };

export function companionReducer(state: CompanionState, event: CompanionEvent): CompanionState {
  switch (event.type) {
    case "listen":
      // A new turn clears the previous reply's face and any message.
      return state.phase === "idle" ? { phase: "listening", emotion: "neutral", notice: null } : state;
    case "send":
      return state.phase === "idle" || state.phase === "listening"
        ? { phase: "thinking", emotion: "neutral", notice: null }
        : state;
    case "cancel":
      return state.phase === "listening" ? { ...state, phase: "idle" } : state;
    case "reply":
      // The face keeps the reply's expression until the speech ends or the next turn starts.
      return state.phase === "thinking"
        ? { phase: event.speaking ? "speaking" : "idle", emotion: event.emotion, notice: null }
        : state;
    case "play":
      return state.phase === "idle" ? { phase: "speaking", emotion: event.emotion, notice: null } : state;
    case "speechEnded":
      return state.phase === "speaking" ? { ...state, phase: "idle", emotion: "neutral" } : state;
    case "reset":
      return initialCompanionState;
    case "fail":
      return { phase: "idle", emotion: "neutral", notice: { tone: "error", message: event.message } };
    case "info":
      return { ...state, phase: state.phase === "speaking" ? "speaking" : "idle", notice: { tone: "info", message: event.message } };
    case "dismiss":
      return { ...state, notice: null };
  }
}

/** Turns getUserMedia/recorder errors into a message a student can act on. */
export function micErrorMessage(error: unknown): string {
  const name = error instanceof Error || error instanceof DOMException ? error.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Mikrofon izni verilmedi. Tarayıcı ayarlarından izin verebilir ya da yazarak konuşabilirsin.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "Mikrofon bulunamadı. Yazarak konuşabilirsin.";
    case "NotReadableError":
    case "AbortError":
      return "Mikrofon şu an kullanılamıyor; başka bir uygulama kullanıyor olabilir.";
    case "NotSupportedError":
      return "Bu tarayıcı mikrofon kaydını desteklemiyor. Yazarak konuşabilirsin.";
    default:
      return "Mikrofon başlatılamadı. Yazarak konuşabilirsin.";
  }
}
