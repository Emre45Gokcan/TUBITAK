// Web robot constants shared by the browser UI and the /api/companion routes.
// No DB or SDK imports here.

/** Push-to-talk limit in the browser (the physical robot allows 60 s). */
export const COMPANION_MAX_RECORDING_SECONDS = 30;
/** The browser records 16 kHz mono 16-bit WAV: 30 s ≈ 0.96 MB, so 1.25 MB leaves room for the header. */
export const COMPANION_SAMPLE_RATE = 16000;
export const COMPANION_MAX_UPLOAD_BYTES = 1.25 * 1024 * 1024;
export const COMPANION_MAX_TEXT_CHARS = 1000;
/** A teacher preview keeps its history in the browser; only this many recent messages are sent. */
export const PREVIEW_HISTORY_LIMIT = 20;

/** Requests per user and per class. Each turn may call STT, Claude and TTS, so these cap cost. */
export const COMPANION_LIMITS = {
  userPer10Min: 20,
  userPerDay: 100,
  classroomPerDay: 400,
  previewPer10Min: 20,
  previewPerDay: 100,
} as const;

export const COMPANION_PHASE_LABELS = {
  idle: "Hazır",
  listening: "Dinliyorum…",
  thinking: "Düşünüyorum…",
  speaking: "Konuşuyorum…",
} as const;
