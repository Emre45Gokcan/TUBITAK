// Assignments (Phase 3). Client-safe (no DB or SDK imports).
// An assignment belongs to one class and points at one published, immutable persona version.
// Its help policy can tighten or change the persona's hint, answer and length settings for this
// assignment only; everything else about the persona stays as published.
import { z } from "zod";
import {
  ANSWER_POLICIES,
  type AnswerPolicy,
  MAX_HINTS,
  type PersonaConfig,
  RESPONSE_LENGTHS,
  SUBJECTS,
} from "@/lib/persona";
import { PERSONALIZATION_MODES, type PersonalizationMode } from "@/lib/assessment";
import { paragraph, singleLine } from "@/lib/text-fields";

export const ASSIGNMENT_MAX_INSTRUCTIONS = 3000;

/** Per-assignment overrides; null means "use the persona's setting". */
export const assignmentPolicySchema = z.object({
  hintLimit: z.number().int().min(0).max(MAX_HINTS).nullable(),
  answerPolicy: z.enum(ANSWER_POLICIES).nullable(),
  responseLength: z.enum(RESPONSE_LENGTHS).nullable(),
});
export type AssignmentPolicy = z.infer<typeof assignmentPolicySchema>;

export const ASSIGNMENT_FORM_FIELDS = [
  "title",
  "instructions",
  "subject",
  "topic",
  "gradeLevel",
  "learningObjective",
  "dueAt",
  "personaVersionId",
  "hintLimit",
  "answerPolicy",
  "responseLength",
  "imagesEnabled",
  "personalization",
] as const;

export const ASSIGNMENT_FIELD_LABELS: Record<(typeof ASSIGNMENT_FORM_FIELDS)[number], string> = {
  title: "Başlık",
  instructions: "Yönerge",
  subject: "Ders",
  topic: "Konu",
  gradeLevel: "Sınıf düzeyi",
  learningObjective: "Öğrenme hedefi",
  dueAt: "Teslim tarihi",
  personaVersionId: "Persona sürümü",
  hintLimit: "İpucu sınırı",
  answerPolicy: "Cevap açıklama politikası",
  responseLength: "Yanıt uzunluğu",
  imagesEnabled: "Fotoğraf gönderme",
  personalization: "Ölçme sonuçlarıyla kişiselleştirme",
};

// Turkey has used UTC+3 all year since 2016; <input type="datetime-local"> has no zone.
const ISTANBUL_OFFSET = "+03:00";

/** "2026-11-20T23:59" (Istanbul time) → Date, or null if it isn't a valid date-time. */
export function parseIstanbulDateTime(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(`${value}:00${ISTANBUL_OFFSET}`);
  // Date rolls "02-30" over to March; a real date-time survives the round trip unchanged.
  return Number.isNaN(date.getTime()) || toIstanbulInputValue(date) !== value ? null : date;
}

/** Date → "2026-11-20T23:59" in Istanbul time, for a datetime-local input. */
export function toIstanbulInputValue(date: Date): string {
  return new Date(date.getTime() + 3 * 60 * 60 * 1000).toISOString().slice(0, 16);
}

const emptyToNull = (value: unknown) => (value === "" || value === undefined ? null : value);

export const assignmentFormSchema = z
  .object({
    title: singleLine(3, 160, "Başlık"),
    instructions: paragraph(ASSIGNMENT_MAX_INSTRUCTIONS, "Yönerge", 10),
    subject: z.enum(SUBJECTS, "Bir ders seçin."),
    topic: singleLine(0, 200, "Konu"),
    gradeLevel: z.coerce
      .number("Sınıf düzeyi seçin.")
      .int()
      .min(9, "Sınıf düzeyi 9-12 olmalı.")
      .max(12, "Sınıf düzeyi 9-12 olmalı."),
    learningObjective: paragraph(500, "Öğrenme hedefi", 5),
    dueAt: z
      .string()
      .transform((value, ctx) => {
        if (!value) return null;
        const date = parseIstanbulDateTime(value);
        if (!date) {
          ctx.addIssue({ code: "custom", message: "Geçerli bir tarih ve saat girin." });
          return z.NEVER;
        }
        return date;
      }),
    personaVersionId: z.uuid("Yayımlanmış bir persona sürümü seçin."),
    hintLimit: z.preprocess(emptyToNull, z.coerce.number().int().min(0).max(MAX_HINTS).nullable()),
    answerPolicy: z.preprocess(emptyToNull, z.enum(ANSWER_POLICIES).nullable()),
    responseLength: z.preprocess(emptyToNull, z.enum(RESPONSE_LENGTHS).nullable()),
    /** Checkbox: "on" when ticked, missing (empty) otherwise. */
    imagesEnabled: z.string().optional().transform((value) => value === "on"),
    personalization: z.preprocess((value) => (value === "" || value === undefined ? "off" : value), z.enum(PERSONALIZATION_MODES)),
  })
  .transform(({ hintLimit, answerPolicy, responseLength, ...rest }) => ({
    ...rest,
    policy: { hintLimit, answerPolicy, responseLength } satisfies AssignmentPolicy,
  }));
export type AssignmentInput = z.output<typeof assignmentFormSchema>;

/** The persona's teaching settings with this assignment's overrides applied. */
export function effectiveTeaching(
  teaching: PersonaConfig["teaching"],
  policy: AssignmentPolicy,
): PersonaConfig["teaching"] {
  return {
    ...teaching,
    hintLimit: policy.hintLimit ?? teaching.hintLimit,
    answerPolicy: policy.answerPolicy ?? teaching.answerPolicy,
    responseLength: policy.responseLength ?? teaching.responseLength,
  };
}

const REVEAL_SUMMARY: Record<AnswerPolicy, string> = {
  hints_only: "Tam çözümü vermez; seni kendi çözümüne yönlendirir.",
  after_attempt: "Doğru cevabı ancak sen kendi çözüm denemeni paylaştıktan sonra açıklar.",
  after_hints: "İpuçları bittikten sonra çözümü adım adım açıklayabilir.",
  on_request: "İstersen cevabı açıklayabilir; önce ne düşündüğünü sorar.",
};

/** The help rules in words a student understands (shown on the assignment page). */
export function helpSummary(teaching: Pick<PersonaConfig["teaching"], "hintLimit" | "answerPolicy">): string {
  const hints =
    teaching.hintLimit === 0
      ? "Robot bu ödevde ipucu vermez; sorularla seni yönlendirir."
      : `Robot bu ödevde aynı soru için en fazla ${teaching.hintLimit} ipucu verir.`;
  return `${hints} ${REVEAL_SUMMARY[teaching.answerPolicy]}`;
}

/** A stored assignment row or a parsed form: the fields the editor can change. */
type Comparable = {
  title: string;
  instructions: string;
  subject: string;
  topic: string;
  gradeLevel: number;
  learningObjective: string;
  dueAt: Date | null;
  personaVersionId: string;
  policy: AssignmentPolicy;
  imagesEnabled: boolean;
  personalization: PersonalizationMode;
};

/** Editor fields whose values differ (names only; the audit log adds persona and policy values). */
export function changedAssignmentFields(before: Comparable, after: Comparable): string[] {
  const flat = (a: Comparable): Record<string, string> => ({
    title: a.title,
    instructions: a.instructions,
    subject: a.subject,
    topic: a.topic,
    gradeLevel: String(a.gradeLevel),
    learningObjective: a.learningObjective,
    dueAt: a.dueAt ? a.dueAt.toISOString() : "",
    personaVersionId: a.personaVersionId,
    hintLimit: String(a.policy.hintLimit ?? ""),
    answerPolicy: a.policy.answerPolicy ?? "",
    responseLength: a.policy.responseLength ?? "",
    imagesEnabled: a.imagesEnabled ? "on" : "",
    personalization: a.personalization,
  });
  const x = flat(before);
  const y = flat(after);
  return ASSIGNMENT_FORM_FIELDS.filter((key) => x[key] !== y[key]);
}

/** Editor values for an existing assignment, or for a new one (first assignable version preselected). */
export function assignmentFormDefaults(existing: Comparable | null, firstVersionId = ""): Record<string, string> {
  if (!existing) {
    return {
      title: "",
      instructions: "",
      subject: "matematik",
      topic: "",
      gradeLevel: "9",
      learningObjective: "",
      dueAt: "",
      personaVersionId: firstVersionId,
      hintLimit: "",
      answerPolicy: "",
      responseLength: "",
      imagesEnabled: "",
      personalization: "off",
    };
  }
  return {
    title: existing.title,
    instructions: existing.instructions,
    subject: existing.subject,
    topic: existing.topic,
    gradeLevel: String(existing.gradeLevel),
    learningObjective: existing.learningObjective,
    dueAt: existing.dueAt ? toIstanbulInputValue(existing.dueAt) : "",
    personaVersionId: existing.personaVersionId,
    hintLimit: existing.policy.hintLimit === null ? "" : String(existing.policy.hintLimit),
    answerPolicy: existing.policy.answerPolicy ?? "",
    responseLength: existing.policy.responseLength ?? "",
    imagesEnabled: existing.imagesEnabled ? "on" : "",
    personalization: existing.personalization,
  };
}

export type AssignmentStatus = "draft" | "published" | "archived";

export function assignmentStatus(row: { publishedAt: Date | null; archivedAt: Date | null }): AssignmentStatus {
  if (row.archivedAt) return "archived";
  return row.publishedAt ? "published" : "draft";
}
