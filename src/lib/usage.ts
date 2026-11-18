// Web robot usage budgets and cost estimates (Phase 7A). Client-safe: no DB or SDK imports.
//
// Three layers, strictest wins:
// - HARD_MAX (code): absolute caps nobody can raise from the app. The per-student values match
//   the platform's per-user anti-abuse limits in companion-config (which still apply on top).
// - Platform policy (admin, stored in the database): a default and a ceiling for every budget.
// - Class budget (teacher): any value up to the platform default (or a value an admin approved
//   on request, up to the ceiling). Empty means "use the platform default".

export const USAGE_LIMIT_KEYS = [
  "studentMessagesPerDay",
  "classMessagesPerDay",
  "studentImagesPerDay",
  "classImagesPerDay",
  "studentVoicePerDay",
  "classVoicePerDay",
] as const;
export type UsageLimitKey = (typeof USAGE_LIMIT_KEYS)[number];
export type UsageLimits = Record<UsageLimitKey, number>;
/** A class's own values; a missing key uses the platform default. */
export type UsageLimitOverrides = Partial<UsageLimits>;

export const USAGE_LIMIT_LABELS: Record<UsageLimitKey, string> = {
  studentMessagesPerDay: "Öğrenci başına günlük mesaj",
  classMessagesPerDay: "Sınıf için günlük mesaj",
  studentImagesPerDay: "Öğrenci başına günlük fotoğraf",
  classImagesPerDay: "Sınıf için günlük fotoğraf",
  studentVoicePerDay: "Öğrenci başına günlük sesli mesaj/yanıt",
  classVoicePerDay: "Sınıf için günlük sesli mesaj/yanıt",
};

/** Absolute caps (code). Per-student caps equal the platform's per-user limits across all classes. */
export const HARD_MAX: UsageLimits = {
  studentMessagesPerDay: 100,
  classMessagesPerDay: 5000,
  studentImagesPerDay: 30,
  classImagesPerDay: 1000,
  studentVoicePerDay: 100,
  classVoicePerDay: 5000,
};

/** Platform policy used until an admin saves one. Matches the limits agreed in Phases 1-5. */
export const DEFAULT_PLATFORM_POLICY: { defaults: UsageLimits; ceilings: UsageLimits } = {
  defaults: {
    studentMessagesPerDay: 100,
    classMessagesPerDay: 400,
    studentImagesPerDay: 30,
    classImagesPerDay: 150,
    studentVoicePerDay: 50,
    classVoicePerDay: 300,
  },
  ceilings: {
    studentMessagesPerDay: 100,
    classMessagesPerDay: 1000,
    studentImagesPerDay: 30,
    classImagesPerDay: 300,
    studentVoicePerDay: 100,
    classVoicePerDay: 1000,
  },
};
export type PlatformUsagePolicy = typeof DEFAULT_PLATFORM_POLICY;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1;

/** A stored policy, repaired: every value an integer, defaults ≤ ceilings ≤ HARD_MAX. */
export function normalizePlatformPolicy(stored: unknown): PlatformUsagePolicy {
  const raw = (stored ?? {}) as { defaults?: Record<string, unknown>; ceilings?: Record<string, unknown> };
  const ceilings = {} as UsageLimits;
  const defaults = {} as UsageLimits;
  for (const key of USAGE_LIMIT_KEYS) {
    const ceiling = isCount(raw.ceilings?.[key]) ? raw.ceilings[key] : DEFAULT_PLATFORM_POLICY.ceilings[key];
    ceilings[key] = clamp(ceiling, 1, HARD_MAX[key]);
    const fallback = DEFAULT_PLATFORM_POLICY.defaults[key];
    defaults[key] = clamp(isCount(raw.defaults?.[key]) ? raw.defaults[key] : fallback, 1, ceilings[key]);
  }
  return { defaults, ceilings };
}

/** Only well-formed, positive integer values survive (anything else falls back to the default). */
export function normalizeOverrides(stored: unknown): UsageLimitOverrides {
  const raw = (stored ?? {}) as Record<string, unknown>;
  const overrides: UsageLimitOverrides = {};
  for (const key of USAGE_LIMIT_KEYS) if (isCount(raw[key])) overrides[key] = raw[key];
  return overrides;
}

/** What is enforced for a class: its own value or the default, never above the ceiling. */
export function effectiveLimits(policy: PlatformUsagePolicy, overrides: UsageLimitOverrides): UsageLimits {
  const limits = {} as UsageLimits;
  for (const key of USAGE_LIMIT_KEYS) limits[key] = clamp(overrides[key] ?? policy.defaults[key], 1, policy.ceilings[key]);
  return limits;
}

/**
 * The most a teacher may set by themselves: the platform default, or a higher value an admin
 * already approved for this class (still never above the ceiling).
 */
export function teacherMaximum(policy: PlatformUsagePolicy, overrides: UsageLimitOverrides, key: UsageLimitKey): number {
  return Math.min(policy.ceilings[key], Math.max(policy.defaults[key], overrides[key] ?? 0));
}

// ------------------------------------------------------------------ cost estimates

/**
 * Assumed list prices (USD) used ONLY for estimates. They are not read from the providers and
 * are not what the school is billed: check the providers' pricing pages and the actual invoices.
 * Claude prices: Anthropic list prices per million tokens (October 2026). Audio prices: assumed
 * per-minute list prices for the OpenAI models in use; not verified for this deployment.
 */
export const COST_ASSUMPTIONS = {
  currency: "USD",
  claudePerMillionTokens: {
    "claude-sonnet-5-5": { input: 2, output: 10 },
    "claude-opus-5-5": { input: 4, output: 20 },
    "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  } as Record<string, { input: number; output: number }>,
  speechToTextPerMinute: 0.003,
  textToSpeechPerMinute: 0.015,
  /** Spoken Turkish, roughly: characters per minute of synthesized speech. */
  speechCharsPerMinute: 840,
} as const;

export type MeteredTurn = {
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  recordingSeconds: number | null;
  spokenChars: number | null;
};

/** Estimated provider cost of one turn in USD (0 for anything not metered). */
export function estimateTurnCost(turn: MeteredTurn): number {
  const prices = COST_ASSUMPTIONS.claudePerMillionTokens[turn.model ?? ""] ?? COST_ASSUMPTIONS.claudePerMillionTokens["claude-sonnet-5-5"];
  const tokens = ((turn.inputTokens ?? 0) * prices.input + (turn.outputTokens ?? 0) * prices.output) / 1_000_000;
  const stt = ((turn.recordingSeconds ?? 0) / 60) * COST_ASSUMPTIONS.speechToTextPerMinute;
  const tts = ((turn.spokenChars ?? 0) / COST_ASSUMPTIONS.speechCharsPerMinute) * COST_ASSUMPTIONS.textToSpeechPerMinute;
  return tokens + stt + tts;
}

export function formatUsd(value: number): string {
  if (value === 0) return "$0";
  if (value < 0.01) return "<$0,01";
  return `$${value.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
