// Assessment results (Phase 6). Client-safe: no DB or SDK imports.
// Results are what a teacher recorded; nothing here infers ability or assigns grades.

/** Columns of the import template, in order. `student_name` is only a cross-check, never a key. */
export const ASSESSMENT_COLUMNS = [
  "student_id",
  "student_name",
  "assessment_title",
  "subject",
  "topic",
  "score",
  "max_score",
  "assessment_date",
] as const;
export const REQUIRED_ASSESSMENT_COLUMNS = [
  "student_id",
  "assessment_title",
  "subject",
  "topic",
  "score",
  "max_score",
  "assessment_date",
] as const;
export type AssessmentColumn = (typeof ASSESSMENT_COLUMNS)[number];

export const ASSESSMENT_COLUMN_LABELS: Record<AssessmentColumn, string> = {
  student_id: "Öğrenci kimliği",
  student_name: "Öğrenci adı (yalnızca kontrol)",
  assessment_title: "Ölçme adı",
  subject: "Ders",
  topic: "Konu",
  score: "Puan",
  max_score: "En yüksek puan",
  assessment_date: "Tarih",
};

export const ASSESSMENT_LIMITS = { titleMax: 160, topicMax: 120, maxScore: 10_000 } as const;

export const IMPORT_STATUS_LABELS = {
  preview: "Önizleme",
  completed: "Aktarıldı",
  cancelled: "İptal edildi",
  reverted: "Geri alındı",
} as const;

/** Fields of the correction form (one result). */
export const CORRECTION_FIELDS = ["title", "topic", "score", "maxScore", "date", "reason"] as const;

/**
 * Result ranges used everywhere a result is summarised (dashboard bands, the AI context).
 * Plain percentage ranges on purpose: no "weak"/"strong" labels.
 */
export const RESULT_RANGES = [
  { label: "%0-39", min: 0 },
  { label: "%40-59", min: 40 },
  { label: "%60-79", min: 60 },
  { label: "%80-100", min: 80 },
] as const;
export type ResultRange = (typeof RESULT_RANGES)[number]["label"];

/**
 * When the dashboard suggests extra support (a transparent rule, not AI, not a grade):
 * - a student: at least `studentMinResults` results in a topic and the latest two below `studentBelowPercent`;
 * - the class: results from at least `classMinStudents` students and their latest results averaging below `classBelowPercent`.
 * A single low result never triggers a suggestion. Each class may tune the rule within SUPPORT_RULE_BOUNDS.
 */
export type SupportRules = { studentMinResults: number; studentBelowPercent: number; classMinStudents: number; classBelowPercent: number };
export const DEFAULT_SUPPORT_RULES: SupportRules = { studentMinResults: 2, studentBelowPercent: 50, classMinStudents: 5, classBelowPercent: 60 };
/** Bounds teachers may choose from. Class suggestions never cover fewer than 5 students. */
export const SUPPORT_RULE_BOUNDS: Record<keyof SupportRules, { min: number; max: number }> = {
  studentMinResults: { min: 2, max: 5 },
  studentBelowPercent: { min: 30, max: 70 },
  classMinStudents: { min: 5, max: 40 },
  classBelowPercent: { min: 30, max: 80 },
};
export const SUPPORT_RULE_LABELS: Record<keyof SupportRules, string> = {
  studentMinResults: "Öğrenci önerisi için bir konudaki en az sonuç sayısı",
  studentBelowPercent: "Öğrenci önerisi: son iki sonucun altında kalması gereken yüzde",
  classMinStudents: "Sınıf önerisi için en az öğrenci sayısı",
  classBelowPercent: "Sınıf önerisi: son sonuç ortalamasının altında kalması gereken yüzde",
};

/** A stored rule set, repaired: anything missing or out of bounds uses the default. */
export function normalizeSupportRules(stored: unknown): SupportRules {
  const raw = (stored ?? {}) as Record<string, unknown>;
  const rules = { ...DEFAULT_SUPPORT_RULES };
  for (const key of Object.keys(SUPPORT_RULE_BOUNDS) as (keyof SupportRules)[]) {
    const value = raw[key];
    const { min, max } = SUPPORT_RULE_BOUNDS[key];
    if (typeof value === "number" && Number.isInteger(value) && value >= min && value <= max) rules[key] = value;
  }
  return rules;
}

/** Percentage with one decimal. */
export function percentOf(score: number, maxScore: number): number {
  return Math.round((score / maxScore) * 1000) / 10;
}

export function resultRange(percent: number): ResultRange {
  let range: ResultRange = RESULT_RANGES[0].label;
  for (const r of RESULT_RANGES) if (percent >= r.min) range = r.label;
  return range;
}

/** Whitespace collapsed, trimmed. */
export function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Case-insensitive (Turkish rules) key for topics and titles: "İntegral" = "integral". */
export function textKey(value: string): string {
  return normalizeText(value).toLocaleLowerCase("tr-TR");
}

/** One assessment of one student: same subject, topic, title and date. */
export function assessmentKey(record: { subject: string; topic: string; title: string; date: string }): string {
  return [record.subject, textKey(record.topic), textKey(record.title), record.date].join("|");
}

export type PersonalizationMode = "off" | "topic";
export const PERSONALIZATION_MODES = ["off", "topic"] as const;
export const PERSONALIZATION_LABELS: Record<PersonalizationMode, string> = {
  off: "Kapalı",
  topic: "Bu ödevin ders ve konusundaki ölçme sonuçlarını kullan",
};
/** At most this many recent results go into one AI context. */
export const PERSONALIZATION_MAX_RESULTS = 5;

/**
 * Assessment results are kept this many days after their assessment date: separate from (and much
 * longer than) conversation retention. 365 is a provisional development value; set the school's.
 */
export const DEFAULT_ASSESSMENT_RETENTION_DAYS = 365;
export const MIN_ASSESSMENT_RETENTION_DAYS = 30;
export const MAX_ASSESSMENT_RETENTION_DAYS = 1825;

export function parseAssessmentRetentionDays(value: string | undefined | null): number {
  const days = Number(value);
  return Number.isInteger(days) && days >= MIN_ASSESSMENT_RETENTION_DAYS && days <= MAX_ASSESSMENT_RETENTION_DAYS
    ? days
    : DEFAULT_ASSESSMENT_RETENTION_DAYS;
}
