// Mini assessments (Phase 7C): formative checks of learning, separate from chatbot use and from
// official assessment records. Client-safe and pure: types, limits, validation, deterministic
// scoring, the student view (no keys) and rule-based analytics. Unit-tested.
import { z } from "zod";
import { percentOf } from "@/lib/assessment";
import { SUBJECTS } from "@/lib/persona";
import { paragraph, singleLine } from "@/lib/text-fields";

export const QUIZ_ITEM_TYPES = ["multiple_choice", "short_answer", "teach_back"] as const;
export type QuizItemType = (typeof QUIZ_ITEM_TYPES)[number];

export const QUIZ_ITEM_TYPE_LABELS: Record<QuizItemType, string> = {
  multiple_choice: "Çoktan seçmeli",
  short_answer: "Kısa yanıt",
  teach_back: "Kendi sözlerinle açıkla (teach-back)",
};

export const QUIZ_LIMITS = {
  maxItems: 20,
  minOptions: 2,
  maxOptions: 6,
  maxCriteria: 6,
  maxItemPoints: 20,
  maxAttempts: 5,
  promptMax: 1500,
  optionMax: 300,
  criterionMax: 300,
  explanationMax: 1000,
  modelAnswerMax: 2000,
  answerMax: 3000,
  feedbackMax: 1000,
  /** AI drafting: questions per request. */
  draftMax: 10,
} as const;

/** Formative submissions are kept this long by default (provisional; separate from official records). */
export const DEFAULT_QUIZ_RETENTION_DAYS = 90;
export const QUIZ_RETENTION_BOUNDS = { min: 30, max: 365 } as const;

export function parseQuizRetentionDays(value: string | undefined | null): number {
  const days = Number(value);
  return Number.isInteger(days) && days >= QUIZ_RETENTION_BOUNDS.min && days <= QUIZ_RETENTION_BOUNDS.max
    ? days
    : DEFAULT_QUIZ_RETENTION_DAYS;
}

export const RELEASE_MODES = ["on_scoring", "manual"] as const;
export type ReleaseMode = (typeof RELEASE_MODES)[number];
export const RELEASE_MODE_LABELS: Record<ReleaseMode, string> = {
  on_scoring: "Puanlanınca: çoktan seçmeli hemen, yazılı yanıtlar öğretmen onayından sonra",
  manual: "Ben paylaşınca: öğretmen sonuçları açana kadar gizli",
};

export const REVIEW_POLICIES = ["score_only", "answers", "answers_and_key"] as const;
export type ReviewPolicy = (typeof REVIEW_POLICIES)[number];
export const REVIEW_POLICY_LABELS: Record<ReviewPolicy, string> = {
  score_only: "Yalnızca toplam puan ve öğretmen geri bildirimi",
  answers: "Ayrıca kendi yanıtları, soru puanları ve geri bildirimleri",
  answers_and_key: "Ayrıca çoktan seçmeli soruların doğru cevabı ve açıklaması",
};

export type Criterion = { points: number; description: string };

type ItemBase = {
  /** Server-chosen, stable within the quiz ("s1a2b3c4"). */
  id: string;
  prompt: string;
  /** Drafted by AI and not yet approved by the teacher: blocks publishing. */
  aiDraft: boolean;
};
export type MultipleChoiceItem = ItemBase & {
  type: "multiple_choice";
  options: { id: string; text: string }[];
  /** Server only: never sent to students before results allow it. */
  correctOptionId: string;
  points: number;
  /** Shown to students only with the "answers_and_key" review policy, after results are visible. */
  explanation: string;
};
export type WrittenItem = ItemBase & {
  type: "short_answer" | "teach_back";
  /** The rubric: the item's maximum score is the sum of the criteria points. */
  criteria: Criterion[];
  /** Whether students see the criteria descriptions (never the points split or the model answer). */
  criteriaVisible: boolean;
  /** Teacher only (and the AI suggestion prompt). */
  modelAnswer: string;
};
export type QuizItem = MultipleChoiceItem | WrittenItem;

export type QuizSettings = { maxAttempts: number; releaseMode: ReleaseMode; reviewPolicy: ReviewPolicy };
export type QuizMeta = { title: string; learningObjective: string; topic: string; subject: string; gradeLevel: number };
/** The editable draft, and (as a snapshot) the content of each immutable published version. */
export type QuizContent = QuizMeta & { settings: QuizSettings; items: QuizItem[] };

export const DEFAULT_QUIZ_SETTINGS: QuizSettings = { maxAttempts: 1, releaseMode: "on_scoring", reviewPolicy: "answers" };

export function itemMaxScore(item: QuizItem): number {
  return item.type === "multiple_choice" ? item.points : item.criteria.reduce((sum, c) => sum + c.points, 0);
}

export function contentMaxScore(content: Pick<QuizContent, "items">): number {
  return content.items.reduce((sum, item) => sum + itemMaxScore(item), 0);
}

// --- Forms --------------------------------------------------------------------------------------

export const QUIZ_META_FIELDS = ["title", "learningObjective", "topic", "subject", "gradeLevel", "maxAttempts", "releaseMode", "reviewPolicy", "assignmentId"] as const;

export const quizMetaSchema = z.object({
  title: singleLine(3, 160, "Başlık"),
  learningObjective: paragraph(500, "Öğrenme hedefi", 5),
  topic: singleLine(2, 200, "Konu"),
  subject: z.enum(SUBJECTS, "Bir ders seçin."),
  gradeLevel: z.coerce.number("Sınıf düzeyi seçin.").int().min(9, "Sınıf düzeyi 9-12 olmalı.").max(12, "Sınıf düzeyi 9-12 olmalı."),
  maxAttempts: z.coerce.number().int().min(1, "Deneme hakkı 1-5 olmalı.").max(QUIZ_LIMITS.maxAttempts, "Deneme hakkı 1-5 olmalı."),
  releaseMode: z.enum(RELEASE_MODES, "Bir paylaşım ayarı seçin."),
  reviewPolicy: z.enum(REVIEW_POLICIES, "Bir inceleme ayarı seçin."),
  assignmentId: z.preprocess((v) => (v === "" || v === undefined || v === null ? null : v), z.uuid("Geçersiz ödev.").nullable()),
});

/** Form values for the quiz information form (a new quiz, or the current draft). */
export function quizMetaFormValues(draft: QuizContent | null, assignmentId: string | null = null): Record<string, string> {
  const settings = draft?.settings ?? DEFAULT_QUIZ_SETTINGS;
  return {
    title: draft?.title ?? "",
    learningObjective: draft?.learningObjective ?? "",
    topic: draft?.topic ?? "",
    subject: draft?.subject ?? "matematik",
    gradeLevel: String(draft?.gradeLevel ?? 9),
    maxAttempts: String(settings.maxAttempts),
    releaseMode: settings.releaseMode,
    reviewPolicy: settings.reviewPolicy,
    assignmentId: assignmentId ?? "",
  };
}

/**
 * "2 | Kırılmayı hız değişimiyle açıklar" per line → criteria. Points 0.5–20 in steps of 0.5.
 * Returns an error message for the first bad line.
 */
export function parseCriteria(text: string): { criteria: Criterion[] } | { error: string } {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return { error: "En az bir değerlendirme ölçütü yazın (ör. “2 | Kavramı doğru tanımlar”)." };
  if (lines.length > QUIZ_LIMITS.maxCriteria) return { error: `En fazla ${QUIZ_LIMITS.maxCriteria} ölçüt yazılabilir.` };
  const criteria: Criterion[] = [];
  for (const [index, line] of lines.entries()) {
    const match = /^(\d+(?:[.,]5)?)\s*\|\s*(.+)$/.exec(line);
    const points = match ? Number(match[1].replace(",", ".")) : NaN;
    if (!match || !(points > 0)) return { error: `${index + 1}. ölçüt “puan | açıklama” biçiminde olmalı (ör. “2 | Kavramı doğru tanımlar”).` };
    const description = match[2].replace(/\s+/g, " ").trim().slice(0, QUIZ_LIMITS.criterionMax);
    criteria.push({ points, description });
  }
  const total = criteria.reduce((s, c) => s + c.points, 0);
  if (total > QUIZ_LIMITS.maxItemPoints) return { error: `Bir sorunun toplam puanı en fazla ${QUIZ_LIMITS.maxItemPoints} olabilir.` };
  return { criteria };
}

export function criteriaText(criteria: Criterion[]): string {
  return criteria.map((c) => `${String(c.points).replace(".", ",")} | ${c.description}`).join("\n");
}

const promptField = paragraph(QUIZ_LIMITS.promptMax, "Soru metni", 5);

/** One item from the editor form (all fields as strings). `id` is the existing or a new server-chosen id. */
export function parseItemForm(values: Record<string, string>, id: string): { item: QuizItem } | { error: string } {
  const type = values.type as QuizItemType;
  if (!(QUIZ_ITEM_TYPES as readonly string[]).includes(type)) return { error: "Bir soru türü seçin." };
  const prompt = promptField.safeParse(values.prompt ?? "");
  if (!prompt.success) return { error: prompt.error.issues[0].message };

  if (type === "multiple_choice") {
    const options: { id: string; text: string }[] = [];
    for (let i = 1; i <= QUIZ_LIMITS.maxOptions; i++) {
      const text = (values[`option${i}`] ?? "").replace(/\s+/g, " ").trim();
      if (text.length > QUIZ_LIMITS.optionMax) return { error: `Seçenekler en fazla ${QUIZ_LIMITS.optionMax} karakter olabilir.` };
      if (text) options.push({ id: `o${i}`, text });
    }
    if (options.length < QUIZ_LIMITS.minOptions) return { error: "En az iki seçenek yazın." };
    if (new Set(options.map((o) => o.text.toLocaleLowerCase("tr"))).size !== options.length) return { error: "Seçenekler birbirinden farklı olmalı." };
    const correctOptionId = `o${values.correct}`;
    if (!options.some((o) => o.id === correctOptionId)) return { error: "Doğru seçeneği işaretleyin (dolu bir seçenek olmalı)." };
    const points = Number(values.points);
    if (!Number.isInteger(points) || points < 1 || points > QUIZ_LIMITS.maxItemPoints) return { error: `Puan 1-${QUIZ_LIMITS.maxItemPoints} arası bir tam sayı olmalı.` };
    const explanation = paragraph(QUIZ_LIMITS.explanationMax, "Açıklama").safeParse(values.explanation ?? "");
    if (!explanation.success) return { error: explanation.error.issues[0].message };
    return { item: { id, type, prompt: prompt.data, options, correctOptionId, points, explanation: explanation.data, aiDraft: false } };
  }

  const parsed = parseCriteria(values.criteria ?? "");
  if ("error" in parsed) return parsed;
  const modelAnswer = paragraph(QUIZ_LIMITS.modelAnswerMax, "Örnek yanıt").safeParse(values.modelAnswer ?? "");
  if (!modelAnswer.success) return { error: modelAnswer.error.issues[0].message };
  return {
    item: {
      id,
      type,
      prompt: prompt.data,
      criteria: parsed.criteria,
      criteriaVisible: values.criteriaVisible === "on",
      modelAnswer: modelAnswer.data,
      aiDraft: false,
    },
  };
}

/** Editor values for an item (or for a new one of a type). */
export function itemFormValues(item: QuizItem | null, type: QuizItemType = "multiple_choice"): Record<string, string> {
  const values: Record<string, string> = { type: item?.type ?? type, prompt: item?.prompt ?? "", points: "1", correct: "1", explanation: "", criteria: "", modelAnswer: "", criteriaVisible: "" };
  for (let i = 1; i <= QUIZ_LIMITS.maxOptions; i++) values[`option${i}`] = "";
  if (item?.type === "multiple_choice") {
    for (const option of item.options) values[`option${option.id.slice(1)}`] = option.text;
    values.correct = item.correctOptionId.slice(1);
    values.points = String(item.points);
    values.explanation = item.explanation;
  } else if (item) {
    values.criteria = criteriaText(item.criteria);
    values.modelAnswer = item.modelAnswer;
    values.criteriaVisible = item.criteriaVisible ? "on" : "";
  }
  return values;
}

/** Why a draft can't be published yet (empty: it can). */
export function publishProblems(content: QuizContent): string[] {
  const problems: string[] = [];
  if (!content.items.length) problems.push("En az bir soru ekleyin.");
  if (content.items.length > QUIZ_LIMITS.maxItems) problems.push(`En fazla ${QUIZ_LIMITS.maxItems} soru olabilir.`);
  const drafts = content.items.filter((i) => i.aiDraft).length;
  if (drafts) problems.push(`${drafts} yapay zekâ taslağı soru henüz onaylanmadı. Her birini inceleyip onaylayın ya da silin.`);
  for (const [index, item] of content.items.entries()) {
    if (item.type === "multiple_choice" && !item.options.some((o) => o.id === item.correctOptionId)) {
      problems.push(`${index + 1}. sorunun doğru seçeneği yok.`);
    }
    if (item.type !== "multiple_choice" && !item.criteria.length) problems.push(`${index + 1}. sorunun ölçütü yok.`);
  }
  return problems;
}

// --- What students receive ----------------------------------------------------------------------

export type StudentQuizItem = {
  id: string;
  type: QuizItemType;
  prompt: string;
  maxScore: number;
  options?: { id: string; text: string }[];
  /** Only when the teacher made the criteria visible: descriptions, no points, no model answer. */
  criteria?: string[];
};

/**
 * The quiz as a student may see it before results: questions, options and visible criteria only.
 * Built field by field (an allow-list), so answer keys, explanations, model answers, private
 * criteria and AI flags can't leak through a new property.
 */
export function studentView(content: QuizContent): { title: string; learningObjective: string; topic: string; gradeLevel: number; maxScore: number; items: StudentQuizItem[] } {
  return {
    title: content.title,
    learningObjective: content.learningObjective,
    topic: content.topic,
    gradeLevel: content.gradeLevel,
    maxScore: contentMaxScore(content),
    items: content.items.map((item) =>
      item.type === "multiple_choice"
        ? { id: item.id, type: item.type, prompt: item.prompt, maxScore: item.points, options: item.options.map((o) => ({ id: o.id, text: o.text })) }
        : {
            id: item.id,
            type: item.type,
            prompt: item.prompt,
            maxScore: itemMaxScore(item),
            ...(item.criteriaVisible ? { criteria: item.criteria.map((c) => c.description) } : {}),
          },
    ),
  };
}

// --- Submissions and scoring --------------------------------------------------------------------

export type ResponseAnswer = { choice: string | null } | { text: string };
export type ScoredResponse = { itemId: string; itemType: QuizItemType; answer: ResponseAnswer; autoScore: number | null; maxScore: number };

/**
 * A student's submission checked against the version they answered. Unknown fields are ignored;
 * a choice that isn't an option of the item is rejected; written answers are trimmed and capped.
 * Multiple choice is scored here, deterministically (a measured result). Written answers get no
 * score: only a teacher can give one (AI may only suggest).
 */
export function scoreSubmission(content: QuizContent, form: Record<string, string>): { responses: ScoredResponse[]; autoScore: number; maxScore: number; needsReview: boolean } | { error: string } {
  const responses: ScoredResponse[] = [];
  for (const item of content.items) {
    const raw = form[`answer.${item.id}`] ?? "";
    if (item.type === "multiple_choice") {
      const choice = raw.trim() || null;
      if (choice !== null && !item.options.some((o) => o.id === choice)) return { error: "Geçersiz bir seçenek gönderildi. Sayfayı yenileyip tekrar deneyin." };
      responses.push({ itemId: item.id, itemType: item.type, answer: { choice }, autoScore: choice === item.correctOptionId ? item.points : 0, maxScore: item.points });
    } else {
      const text = raw.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
      if (text.length > QUIZ_LIMITS.answerMax) return { error: `Yanıtlar en fazla ${QUIZ_LIMITS.answerMax} karakter olabilir.` };
      responses.push({ itemId: item.id, itemType: item.type, answer: { text }, autoScore: null, maxScore: itemMaxScore(item) });
    }
  }
  const autoScore = responses.reduce((sum, r) => sum + (r.autoScore ?? 0), 0);
  return { responses, autoScore, maxScore: contentMaxScore(content), needsReview: responses.some((r) => r.autoScore === null) };
}

/** A teacher's score for a written answer: 0…max in steps of 0.5 (comma or dot), or null. */
export function parseTeacherScore(value: string, max: number): number | null {
  const score = Number(value.trim().replace(",", "."));
  if (value.trim() === "" || !Number.isFinite(score) || score < 0 || score > max || Math.round(score * 2) !== score * 2) return null;
  return score;
}

/** An AI suggestion clamped to the item's range and rounded to 0.5 (never trusted as is). */
export function clampSuggestion(score: number, max: number): number {
  if (!Number.isFinite(score)) return 0;
  return Math.min(max, Math.max(0, Math.round(score * 2) / 2));
}

/** Whether a student may see an attempt's scores and feedback now. */
export function resultsVisible(attempt: { status: "awaiting_review" | "scored" }, quiz: { releaseMode: ReleaseMode; resultsReleasedAt: Date | string | null }): boolean {
  if (attempt.status !== "scored") return false;
  return quiz.releaseMode === "on_scoring" || quiz.resultsReleasedAt !== null;
}

// --- Rule-based analytics -----------------------------------------------------------------------

export type ScoredAttempt = { studentId: string; quizId: string; topic: string; submittedAt: Date; finalScore: number; maxScore: number };

/**
 * Evidence by topic: each student's first and latest teacher-confirmed (or automatically scored)
 * result per topic. Class figures only when at least `minStudents` students have a result
 * (otherwise null). Rule-based; no AI; no ability labels.
 */
export function topicEvidence(attempts: ScoredAttempt[], minStudents: number, belowPercent: number) {
  const byTopic = new Map<string, Map<string, ScoredAttempt[]>>();
  for (const a of attempts) {
    const key = a.topic.toLocaleLowerCase("tr").replace(/\s+/g, " ").trim();
    const students = byTopic.get(key) ?? new Map<string, ScoredAttempt[]>();
    students.set(a.studentId, [...(students.get(a.studentId) ?? []), a]);
    byTopic.set(key, students);
  }
  return [...byTopic.entries()].map(([, students]) => {
    const perStudent = [...students.entries()].map(([studentId, list]) => {
      const sorted = [...list].sort((x, y) => x.submittedAt.getTime() - y.submittedAt.getTime());
      const first = sorted[0];
      const latest = sorted[sorted.length - 1];
      return {
        studentId,
        results: sorted.length,
        firstPercent: percentOf(first.finalScore, first.maxScore),
        latestPercent: percentOf(latest.finalScore, latest.maxScore),
        latestAt: latest.submittedAt,
      };
    });
    const enough = perStudent.length >= minStudents;
    const classAverage = enough ? Math.round((perStudent.reduce((s, p) => s + p.latestPercent, 0) / perStudent.length) * 10) / 10 : null;
    const topic = [...students.values()][0][0].topic;
    return {
      topic,
      students: perStudent.length,
      classAverage,
      /** Rule-based indicator, shown only with enough students. */
      reviewSuggested: classAverage !== null && classAverage < belowPercent,
      perStudent,
    };
  });
}

/**
 * Per-item statistics of one quiz version: share correct and option counts (multiple choice),
 * average confirmed score (written). Null when fewer than `minStudents` students answered.
 */
export function itemStatistics(
  content: QuizContent,
  responses: { studentId: string; itemId: string; answer: ResponseAnswer; finalScore: number | null }[],
  minStudents: number,
) {
  return content.items.map((item) => {
    const mine = responses.filter((r) => r.itemId === item.id);
    const students = new Set(mine.map((r) => r.studentId)).size;
    if (students < minStudents) return { itemId: item.id, students, stats: null };
    if (item.type === "multiple_choice") {
      const choices = Object.fromEntries(item.options.map((o) => [o.id, 0]));
      let blank = 0;
      for (const r of mine) {
        const choice = "choice" in r.answer ? r.answer.choice : null;
        if (choice && choice in choices) choices[choice]++;
        else blank++;
      }
      const correct = mine.filter((r) => "choice" in r.answer && r.answer.choice === item.correctOptionId).length;
      return { itemId: item.id, students, stats: { kind: "choice" as const, correctShare: Math.round((correct / mine.length) * 1000) / 10, choices, blank } };
    }
    const scored = mine.filter((r) => r.finalScore !== null);
    const average = scored.length ? Math.round((scored.reduce((s, r) => s + (r.finalScore ?? 0), 0) / scored.length) * 10) / 10 : null;
    return { itemId: item.id, students, stats: { kind: "written" as const, averageScore: average, scored: scored.length, maxScore: itemMaxScore(item) } };
  });
}

export type StudentAttemptView = {
  attemptNumber: number;
  submittedAt: Date;
  /** Scores and feedback are visible (per the release setting). */
  visible: boolean;
  awaitingReview: boolean;
  score: { finalScore: number; maxScore: number; percent: number } | null;
  feedback: string | null;
  /** Null with the "score_only" review policy. */
  items:
    | {
        id: string;
        type: QuizItemType;
        prompt: string;
        maxScore: number;
        answer: string | null;
        score: number | null;
        feedback: string | null;
        /** Only with "answers_and_key", after results are visible, for multiple choice. */
        key: { correctOption: string; explanation: string } | null;
      }[]
    | null;
};

/**
 * One of the student's own attempts as they may see it. An allow-list: never AI suggestions,
 * model answers, rubric points or unreleased scores; the answer key only when the teacher's
 * review policy allows it and results are visible.
 */
export function studentAttemptView(input: {
  content: QuizContent;
  settings: Pick<QuizSettings, "releaseMode" | "reviewPolicy">;
  resultsReleasedAt: Date | string | null;
  attempt: { attemptNumber: number; status: "awaiting_review" | "scored"; finalScore: number | null; maxScore: number; feedback: string | null; submittedAt: Date };
  responses: { itemId: string; answer: ResponseAnswer; autoScore: number | null; teacherScore: number | null; teacherFeedback: string | null }[];
}): StudentAttemptView {
  const { content, settings, attempt } = input;
  const visible = resultsVisible(attempt, { releaseMode: settings.releaseMode, resultsReleasedAt: input.resultsReleasedAt });
  const byItem = new Map(input.responses.map((r) => [r.itemId, r]));
  return {
    attemptNumber: attempt.attemptNumber,
    submittedAt: attempt.submittedAt,
    visible,
    awaitingReview: attempt.status === "awaiting_review",
    score:
      visible && attempt.finalScore !== null
        ? { finalScore: attempt.finalScore, maxScore: attempt.maxScore, percent: percentOf(attempt.finalScore, attempt.maxScore) }
        : null,
    feedback: visible ? attempt.feedback : null,
    items:
      settings.reviewPolicy === "score_only"
        ? null
        : content.items.map((item) => {
            const response = byItem.get(item.id);
            const answer = !response
              ? null
              : "choice" in response.answer
                ? item.type === "multiple_choice"
                  ? (item.options.find((o) => o.id === (response.answer as { choice: string | null }).choice)?.text ?? null)
                  : null
                : response.answer.text;
            return {
              id: item.id,
              type: item.type,
              prompt: item.prompt,
              maxScore: itemMaxScore(item),
              answer,
              score: visible && response ? (item.type === "multiple_choice" ? response.autoScore : response.teacherScore) : null,
              feedback: visible && response ? response.teacherFeedback : null,
              key:
                visible && settings.reviewPolicy === "answers_and_key" && item.type === "multiple_choice"
                  ? { correctOption: item.options.find((o) => o.id === item.correctOptionId)?.text ?? "", explanation: item.explanation }
                  : null,
            };
          }),
  };
}

export const QUIZ_STATUS_LABELS = { draft: "Taslak", published: "Yayımlandı", archived: "Arşivlendi" } as const;

export const formatScore = (n: number) => n.toLocaleString("tr-TR", { maximumFractionDigits: 2 });
