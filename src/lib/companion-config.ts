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

/** One photo per message (homework, diagram, graph, handwriting). Checked again on the server. */
export const COMPANION_MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const COMPANION_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
/** Longest edge of a stored image; Claude reads up to about this size without downscaling. */
export const COMPANION_IMAGE_MAX_EDGE = 1568;

/**
 * Platform anti-abuse limits per user. Each turn may call STT, Claude and TTS, so these cap cost.
 * Per-class daily budgets (messages, voice, photos) are configurable: see src/lib/usage.ts.
 */
export const COMPANION_LIMITS = {
  userPer10Min: 20,
  /** Across all classes; a class's per-student budget can't exceed it (HARD_MAX). */
  userPerDay: 100,
  previewPer10Min: 20,
  previewPerDay: 100,
  /** Messages with a photo cost more (image tokens, storage), so they have their own daily cap. */
  imagesPerUserDay: 30,
  previewImagesPerDay: 30,
} as const;

export const COMPANION_PHASE_LABELS = {
  idle: "Hazır",
  listening: "Dinliyorum…",
  thinking: "Düşünüyorum…",
  speaking: "Konuşuyorum…",
} as const;
