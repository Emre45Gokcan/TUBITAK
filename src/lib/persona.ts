// Teacher-defined pedagogical personas. Client-safe (no DB or SDK imports).
// A persona has three independent parts, stored as separate objects:
//   character — how it looks and sounds (name, avatar, voice, tone, language, personality)
//   teaching  — how it teaches (method, goal, hints, answer reveal, questions, reply length, teacher notes)
//   scope     — where it is meant to be used (subjects, grades, topic)
// Any character can be combined with any teaching method.
import { z } from "zod";
import { ROBOT_VOICES } from "@/lib/robot-config";

export const PERSONA_SCHEMA_VERSION = 1;

export const PERSONA_AVATARS = ["classic", "night", "forest", "plum", "graphite"] as const;
export type PersonaAvatar = (typeof PERSONA_AVATARS)[number];
export const AVATAR_LABELS: Record<PersonaAvatar, string> = {
  classic: "Klasik",
  night: "Gece mavisi",
  forest: "Orman",
  plum: "Mürdüm",
  graphite: "Grafit",
};

export const PERSONA_TONES = ["warm", "calm", "energetic", "formal"] as const;
export type PersonaTone = (typeof PERSONA_TONES)[number];
export const TONE_LABELS: Record<PersonaTone, string> = {
  warm: "Samimi",
  calm: "Sakin",
  energetic: "Enerjik",
  formal: "Resmi",
};

export const PERSONA_LANGUAGES = ["tr", "en"] as const;
export type PersonaLanguage = (typeof PERSONA_LANGUAGES)[number];
export const LANGUAGE_LABELS: Record<PersonaLanguage, string> = { tr: "Türkçe", en: "İngilizce" };

export const TEACHING_METHODS = [
  "socratic",
  "step_by_step",
  "error_analysis",
  "scientific_inquiry",
  "exam_strategy",
  "argumentation",
] as const;
export type TeachingMethod = (typeof TEACHING_METHODS)[number];
export const METHOD_LABELS: Record<TeachingMethod, { label: string; description: string }> = {
  socratic: { label: "Sokratik sorgulama", description: "Sorularla öğrencinin kendi düşüncesini kurmasını sağlar." },
  step_by_step: { label: "Adım adım anlatım", description: "Konuyu küçük adımlara böler, her adımda kontrol sorusu sorar." },
  error_analysis: { label: "Hata analizi", description: "Öğrencinin çözümündeki hatayı kendisinin bulmasına yardım eder." },
  scientific_inquiry: { label: "Bilimsel keşif", description: "Hipotez, kanıt ve deney mantığıyla düşündürür." },
  exam_strategy: { label: "Sınav stratejisi", description: "Geri çağırma, zaman yönetimi ve kısa sorularla tekrar yaptırır." },
  argumentation: { label: "Argümantasyon", description: "Metin yorumu, kanıt ve karşı görüşle gerekçeli yazmayı çalıştırır." },
};

export const ANSWER_POLICIES = ["hints_only", "after_attempt", "after_hints", "on_request"] as const;
export type AnswerPolicy = (typeof ANSWER_POLICIES)[number];
export const ANSWER_POLICY_LABELS: Record<AnswerPolicy, string> = {
  hints_only: "Tam cevabı hiç verme; yalnızca ipucu ve yönlendirme",
  after_attempt: "Öğrenci kendi denemesini paylaştıktan sonra açıklayabilir",
  after_hints: "İpucu hakkı bittikten sonra çözümü adım adım açıklayabilir",
  on_request: "Öğrenci isterse açıklayabilir (önce kısa bir kontrol sorusuyla)",
};

export const QUESTION_FREQUENCIES = ["low", "medium", "high"] as const;
export type QuestionFrequency = (typeof QUESTION_FREQUENCIES)[number];
export const QUESTION_FREQUENCY_LABELS: Record<QuestionFrequency, string> = {
  low: "Az (gerektiğinde)",
  medium: "Orta (çoğu yanıtta bir soru)",
  high: "Sık (her yanıtta en az bir soru)",
};

export const RESPONSE_LENGTHS = ["short", "medium", "long"] as const;
export type ResponseLength = (typeof RESPONSE_LENGTHS)[number];
export const RESPONSE_LENGTH_LABELS: Record<ResponseLength, string> = {
  short: "Kısa (1-3 cümle)",
  medium: "Orta (en fazla 5 cümle)",
  long: "Uzun (en fazla 8 cümle)",
};

export const SUBJECTS = [
  "matematik",
  "fizik",
  "kimya",
  "biyoloji",
  "edebiyat",
  "tarih",
  "cografya",
  "felsefe",
  "ingilizce",
  "genel",
] as const;
export type Subject = (typeof SUBJECTS)[number];
export const SUBJECT_LABELS: Record<Subject, string> = {
  matematik: "Matematik",
  fizik: "Fizik",
  kimya: "Kimya",
  biyoloji: "Biyoloji",
  edebiyat: "Türk Dili ve Edebiyatı",
  tarih: "Tarih",
  cografya: "Coğrafya",
  felsefe: "Felsefe",
  ingilizce: "İngilizce",
  genel: "Genel çalışma becerileri",
};

export const GRADES = [9, 10, 11, 12] as const;
export const MAX_HINTS = 5;
export const MAX_TEACHER_INSTRUCTIONS = 1500;
/** Personas a teacher may own (archived ones included). */
export const MAX_PERSONAS_PER_TEACHER = 100;

// Single line, no control characters: names and labels end up inside the system prompt.
const singleLine = (min: number, max: number, label: string) =>
  z
    .string()
    .transform((value) => value.replace(/\s+/g, " ").trim())
    .pipe(
      z
        .string()
        .min(min, `${label} en az ${min} karakter olmalı.`)
        .max(max, `${label} en fazla ${max} karakter olabilir.`),
    );

const paragraph = (max: number, label: string) =>
  z
    .string()
    // Keep line breaks, drop other control characters.
    .transform((value) => value.replace(/[^\S\n]+/g, " ").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").trim())
    .pipe(z.string().max(max, `${label} en fazla ${max} karakter olabilir.`));

export const personaCharacterSchema = z.object({
  name: singleLine(2, 60, "Persona adı"),
  description: paragraph(300, "Açıklama"),
  avatar: z.enum(PERSONA_AVATARS, "Bir görünüm seçin."),
  voice: z.enum(ROBOT_VOICES, "Geçerli bir ses seçin."),
  tone: z.enum(PERSONA_TONES, "Bir iletişim tonu seçin."),
  language: z.enum(PERSONA_LANGUAGES, "Bir dil seçin."),
  personality: paragraph(500, "Kişilik özellikleri"),
});

export const personaTeachingSchema = z.object({
  method: z.enum(TEACHING_METHODS, "Bir öğretim yöntemi seçin."),
  learningGoal: paragraph(500, "Öğrenme hedefi"),
  hintLimit: z.coerce
    .number("İpucu sınırı bir sayı olmalı.")
    .int("İpucu sınırı tam sayı olmalı.")
    .min(0, "İpucu sınırı 0 ile 5 arasında olmalı.")
    .max(MAX_HINTS, "İpucu sınırı 0 ile 5 arasında olmalı."),
  answerPolicy: z.enum(ANSWER_POLICIES, "Bir cevap açıklama politikası seçin."),
  questionFrequency: z.enum(QUESTION_FREQUENCIES, "Soru sorma sıklığını seçin."),
  responseLength: z.enum(RESPONSE_LENGTHS, "Yanıt uzunluğunu seçin."),
  teacherInstructions: paragraph(MAX_TEACHER_INSTRUCTIONS, "Öğretmen talimatı"),
});

const grade = z.coerce.number().int().min(9, "Sınıf düzeyi 9-12 olmalı.").max(12, "Sınıf düzeyi 9-12 olmalı.");

export const personaScopeSchema = z
  .object({
    subjects: z.array(z.enum(SUBJECTS)).min(1, "En az bir ders seçin.").max(SUBJECTS.length),
    gradeMin: grade,
    gradeMax: grade,
    topic: singleLine(0, 200, "Konu"),
  })
  .refine((scope) => scope.gradeMin <= scope.gradeMax, {
    path: ["gradeMax"],
    message: "En yüksek sınıf düzeyi en düşükten küçük olamaz.",
  });

export const personaConfigSchema = z.object({
  schemaVersion: z.literal(PERSONA_SCHEMA_VERSION),
  character: personaCharacterSchema,
  teaching: personaTeachingSchema,
  scope: personaScopeSchema,
});
export type PersonaConfig = z.infer<typeof personaConfigSchema>;

/** The editor's fields are flat (one name per input), so errors map straight onto inputs. */
export const PERSONA_FORM_FIELDS = [
  "name",
  "description",
  "avatar",
  "voice",
  "tone",
  "language",
  "personality",
  "method",
  "learningGoal",
  "hintLimit",
  "answerPolicy",
  "questionFrequency",
  "responseLength",
  "teacherInstructions",
  "gradeMin",
  "gradeMax",
  "topic",
] as const;

export function personaConfigFromForm(formData: FormData) {
  const get = (key: string) => String(formData.get(key) ?? "");
  return personaConfigSchema.safeParse({
    schemaVersion: PERSONA_SCHEMA_VERSION,
    character: {
      name: get("name"),
      description: get("description"),
      avatar: get("avatar"),
      voice: get("voice"),
      tone: get("tone"),
      language: get("language"),
      personality: get("personality"),
    },
    teaching: {
      method: get("method"),
      learningGoal: get("learningGoal"),
      hintLimit: get("hintLimit"),
      answerPolicy: get("answerPolicy"),
      questionFrequency: get("questionFrequency"),
      responseLength: get("responseLength"),
      teacherInstructions: get("teacherInstructions"),
    },
    scope: {
      subjects: formData.getAll("subjects").map(String),
      gradeMin: get("gradeMin"),
      gradeMax: get("gradeMax"),
      topic: get("topic"),
    },
  });
}

/** Turns nested schema errors into the flat field names of the editor. */
export function personaFieldErrors(error: z.ZodError): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    // ["character", "name"] → "name"; ["scope", "subjects", 0] → "subjects"
    const key = String(issue.path[1] ?? issue.path[0] ?? "form");
    (fieldErrors[key] ??= []).push(issue.message);
  }
  return fieldErrors;
}

/** Current form values, to refill the editor after a validation error. */
export function personaFormValues(formData: FormData): Record<string, string> {
  return {
    ...Object.fromEntries(PERSONA_FORM_FIELDS.map((key) => [key, String(formData.get(key) ?? "")])),
    subjects: formData.getAll("subjects").map(String).join(","),
  };
}

/** Values for a new persona that doesn't start from a template. */
export const BLANK_PERSONA: PersonaConfig = {
  schemaVersion: PERSONA_SCHEMA_VERSION,
  character: {
    name: "Yeni persona",
    description: "",
    avatar: "classic",
    voice: "nova",
    tone: "warm",
    language: "tr",
    personality: "Sabırlı, meraklı ve saygılı bir çalışma arkadaşı.",
  },
  teaching: {
    method: "step_by_step",
    learningGoal: "",
    hintLimit: 2,
    answerPolicy: "after_attempt",
    questionFrequency: "medium",
    responseLength: "short",
    teacherInstructions: "",
  },
  scope: { subjects: ["genel"], gradeMin: 9, gradeMax: 12, topic: "" },
};

/** Flattens a config for the editor's default values. */
export function personaFormDefaults(config: PersonaConfig): Record<string, string> {
  const { character, teaching, scope } = config;
  return {
    ...character,
    ...teaching,
    hintLimit: String(teaching.hintLimit),
    subjects: scope.subjects.join(","),
    gradeMin: String(scope.gradeMin),
    gradeMax: String(scope.gradeMax),
    topic: scope.topic,
  };
}

export const PERSONA_FIELD_LABELS: Record<(typeof PERSONA_FORM_FIELDS)[number] | "subjects", string> = {
  name: "Ad",
  description: "Açıklama",
  avatar: "Görünüm",
  voice: "Ses",
  tone: "İletişim tonu",
  language: "Dil",
  personality: "Kişilik özellikleri",
  method: "Öğretim yöntemi",
  learningGoal: "Öğrenme hedefi",
  hintLimit: "İpucu sınırı",
  answerPolicy: "Cevap açıklama politikası",
  questionFrequency: "Soru sorma sıklığı",
  responseLength: "Yanıt uzunluğu",
  teacherInstructions: "Öğretmen talimatı",
  subjects: "Dersler",
  gradeMin: "En düşük sınıf",
  gradeMax: "En yüksek sınıf",
  topic: "Konu",
};

/** Editor fields whose values differ (for the audit log; the values themselves aren't logged). */
export function changedPersonaFields(before: PersonaConfig, after: PersonaConfig): string[] {
  const a = personaFormDefaults(before);
  const b = personaFormDefaults(after);
  return Object.keys(PERSONA_FIELD_LABELS).filter((key) => a[key] !== b[key]);
}

export function gradeRangeLabel(scope: { gradeMin: number; gradeMax: number }) {
  return scope.gradeMin === scope.gradeMax ? `${scope.gradeMin}. sınıf` : `${scope.gradeMin}-${scope.gradeMax}. sınıf`;
}
