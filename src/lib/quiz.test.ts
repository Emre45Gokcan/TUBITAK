import { describe, expect, it } from "vitest";
import {
  DEFAULT_QUIZ_RETENTION_DAYS,
  type QuizContent,
  type QuizItem,
  clampSuggestion,
  contentMaxScore,
  itemFormValues,
  itemStatistics,
  parseCriteria,
  parseItemForm,
  parseQuizRetentionDays,
  parseTeacherScore,
  publishProblems,
  resultsVisible,
  scoreSubmission,
  studentAttemptView,
  studentView,
  topicEvidence,
} from "./quiz";

const mc: QuizItem = {
  id: "s1",
  type: "multiple_choice",
  prompt: "Kırılma indisi neyi gösterir?",
  options: [
    { id: "o1", text: "Işığın ortamdaki hız oranını" },
    { id: "o2", text: "Işığın rengini" },
    { id: "o3", text: "GIZLI-DEGIL ama yanlış" },
  ],
  correctOptionId: "o1",
  points: 2,
  explanation: "GIZLI-ACIKLAMA",
  aiDraft: false,
};
const short: QuizItem = {
  id: "s2",
  type: "short_answer",
  prompt: "Snell yasasını yaz.",
  criteria: [
    { points: 2, description: "GIZLI-OLCUT formülü doğru yazar" },
    { points: 1, description: "Terimleri açıklar" },
  ],
  criteriaVisible: false,
  modelAnswer: "GIZLI-ORNEK n1 sin a1 = n2 sin a2",
  aiDraft: false,
};
const teach: QuizItem = {
  id: "s3",
  type: "teach_back",
  prompt: "Kırılmayı bir arkadaşına anlat.",
  criteria: [{ points: 3, description: "ACIK-OLCUT hız değişimini anlatır" }],
  criteriaVisible: true,
  modelAnswer: "GIZLI-ORNEK-2",
  aiDraft: false,
};
const content: QuizContent = {
  title: "Kırılma",
  learningObjective: "Kırılmayı açıklar.",
  topic: "Kırılma",
  subject: "fizik",
  gradeLevel: 10,
  settings: { maxAttempts: 2, releaseMode: "on_scoring", reviewPolicy: "answers" },
  items: [mc, short, teach],
};

describe("question forms", () => {
  it("reads a multiple-choice question and requires a filled, distinct, correct option", () => {
    const base = { type: "multiple_choice", prompt: "Hangisi doğru?", option1: "A", option2: "B", option3: "", correct: "2", points: "3", explanation: "" };
    expect(parseItemForm(base, "x")).toEqual({
      item: { id: "x", type: "multiple_choice", prompt: "Hangisi doğru?", options: [{ id: "o1", text: "A" }, { id: "o2", text: "B" }], correctOptionId: "o2", points: 3, explanation: "", aiDraft: false },
    });
    expect(parseItemForm({ ...base, option2: "" }, "x")).toEqual({ error: "En az iki seçenek yazın." });
    expect(parseItemForm({ ...base, option2: "a" }, "x")).toMatchObject({ error: expect.stringMatching(/farklı/) });
    expect(parseItemForm({ ...base, correct: "3" }, "x")).toMatchObject({ error: expect.stringMatching(/Doğru seçeneği/) });
    expect(parseItemForm({ ...base, points: "21" }, "x")).toMatchObject({ error: expect.stringMatching(/Puan/) });
    expect(parseItemForm({ ...base, type: "essay" }, "x")).toEqual({ error: "Bir soru türü seçin." });
  });

  it("reads rubric criteria as “points | description” lines (0.5 steps, total at most 20)", () => {
    expect(parseCriteria("2 | Tanımlar\n1,5 | Örnek verir")).toEqual({ criteria: [{ points: 2, description: "Tanımlar" }, { points: 1.5, description: "Örnek verir" }] });
    expect(parseCriteria("")).toMatchObject({ error: expect.stringMatching(/En az bir/) });
    expect(parseCriteria("iki | x")).toMatchObject({ error: expect.stringMatching(/1\. ölçüt/) });
    expect(parseCriteria("1,3 | x")).toMatchObject({ error: expect.any(String) });
    expect(parseCriteria("15 | a\n6 | b")).toMatchObject({ error: expect.stringMatching(/20/) });
  });

  it("round-trips every item type through the editor values", () => {
    for (const item of [mc, short, teach]) expect(parseItemForm(itemFormValues(item), item.id)).toEqual({ item });
  });

  it("can't publish without questions or with unapproved AI drafts", () => {
    expect(publishProblems({ ...content, items: [] })).toEqual(["En az bir soru ekleyin."]);
    expect(publishProblems({ ...content, items: [{ ...mc, aiDraft: true }] })[0]).toMatch(/onaylanmadı/);
    expect(publishProblems(content)).toEqual([]);
    expect(contentMaxScore(content)).toBe(8);
  });
});

describe("what students receive", () => {
  it("never contains keys, explanations, model answers, private criteria or rubric points", () => {
    const view = studentView(content);
    const json = JSON.stringify(view);
    for (const secret of ["correctOptionId", "GIZLI-ACIKLAMA", "GIZLI-ORNEK", "GIZLI-OLCUT", "modelAnswer", "explanation", "aiDraft", "points"]) {
      expect(json).not.toContain(secret);
    }
    expect(view.items[2].criteria).toEqual(["ACIK-OLCUT hız değişimini anlatır"]);
    expect(view.items.map((i) => i.maxScore)).toEqual([2, 3, 3]);
  });
});

describe("scoring a submission", () => {
  it("scores multiple choice from the server key and leaves written answers to the teacher", () => {
    const result = scoreSubmission(content, { "answer.s1": "o1", "answer.s2": "  n1 sin a1  ", "answer.s3": "", score: "999", "answer.zz": "x" });
    expect(result).toEqual({
      responses: [
        { itemId: "s1", itemType: "multiple_choice", answer: { choice: "o1" }, autoScore: 2, maxScore: 2 },
        { itemId: "s2", itemType: "short_answer", answer: { text: "n1 sin a1" }, autoScore: null, maxScore: 3 },
        { itemId: "s3", itemType: "teach_back", answer: { text: "" }, autoScore: null, maxScore: 3 },
      ],
      autoScore: 2,
      maxScore: 8,
      needsReview: true,
    });
    const wrong = scoreSubmission({ ...content, items: [mc] }, { "answer.s1": "o2" });
    expect(wrong).toMatchObject({ autoScore: 0, needsReview: false });
    expect(scoreSubmission({ ...content, items: [mc] }, {})).toMatchObject({ autoScore: 0, responses: [{ answer: { choice: null } }] });
  });

  it("rejects choices that aren't options and over-long written answers", () => {
    expect(scoreSubmission(content, { "answer.s1": "o9" })).toMatchObject({ error: expect.stringMatching(/Geçersiz/) });
    expect(scoreSubmission(content, { "answer.s2": "a".repeat(3001) })).toMatchObject({ error: expect.stringMatching(/3000/) });
  });

  it("accepts teacher scores in 0.5 steps within the item's range; clamps AI suggestions", () => {
    expect(["2,5", "3", "0", " 1.5 "].map((v) => parseTeacherScore(v, 3))).toEqual([2.5, 3, 0, 1.5]);
    expect(["", "3,5", "-1", "1,3", "x"].map((v) => parseTeacherScore(v, 3))).toEqual([null, null, null, null, null]);
    expect([clampSuggestion(7, 3), clampSuggestion(-2, 3), clampSuggestion(1.26, 3), clampSuggestion(Number.NaN, 3)]).toEqual([3, 0, 1.5, 0]);
  });
});

describe("what a student sees after submitting", () => {
  const attempt = { attemptNumber: 1, status: "scored" as const, finalScore: 6.5, maxScore: 8, feedback: "Güzel iş", submittedAt: new Date("2026-11-19T10:00:00Z") };
  const responses = [
    { itemId: "s1", answer: { choice: "o1" }, autoScore: 2, teacherScore: null, teacherFeedback: null },
    { itemId: "s2", answer: { text: "n1 sin a1" }, autoScore: null, teacherScore: 2.5, teacherFeedback: "Terimleri açıkla" },
    { itemId: "s3", answer: { text: "Hız değişir" }, autoScore: null, teacherScore: 2, teacherFeedback: null },
  ];

  it("follows the release mode", () => {
    expect(resultsVisible({ status: "scored" }, { releaseMode: "on_scoring", resultsReleasedAt: null })).toBe(true);
    expect(resultsVisible({ status: "awaiting_review" }, { releaseMode: "on_scoring", resultsReleasedAt: null })).toBe(false);
    expect(resultsVisible({ status: "scored" }, { releaseMode: "manual", resultsReleasedAt: null })).toBe(false);
    expect(resultsVisible({ status: "scored" }, { releaseMode: "manual", resultsReleasedAt: new Date() })).toBe(true);
  });

  it("shows only what the review policy allows, never AI data, model answers or private criteria", () => {
    const view = (reviewPolicy: "score_only" | "answers" | "answers_and_key", releaseMode: "on_scoring" | "manual" = "on_scoring") =>
      studentAttemptView({ content, settings: { releaseMode, reviewPolicy }, resultsReleasedAt: null, attempt, responses });

    expect(view("score_only")).toMatchObject({ visible: true, score: { finalScore: 6.5, maxScore: 8, percent: 81.3 }, feedback: "Güzel iş", items: null });
    const answers = view("answers");
    expect(answers.items!.map((i) => [i.answer, i.score, i.key])).toEqual([
      ["Işığın ortamdaki hız oranını", 2, null],
      ["n1 sin a1", 2.5, null],
      ["Hız değişir", 2, null],
    ]);
    expect(view("answers_and_key").items![0].key).toEqual({ correctOption: "Işığın ortamdaki hız oranını", explanation: "GIZLI-ACIKLAMA" });
    const hidden = view("answers_and_key", "manual");
    expect(hidden).toMatchObject({ visible: false, score: null, feedback: null });
    expect(hidden.items!.every((i) => i.score === null && i.key === null && i.feedback === null)).toBe(true);
    for (const v of [answers, hidden]) expect(JSON.stringify(v)).not.toMatch(/GIZLI-ORNEK|GIZLI-OLCUT|aiScore|aiFeedback|aiDraft|correctOptionId/);
  });
});

describe("rule-based analytics", () => {
  const at = (studentId: string, percent: number, day: number, topic = "Kırılma") => ({
    studentId,
    quizId: "q",
    topic,
    submittedAt: new Date(2026, 10, day),
    finalScore: percent,
    maxScore: 100,
  });

  it("shows class figures only with enough students; tracks first and latest results per student", () => {
    const attempts = [at("a", 40, 1), at("a", 80, 5), at("b", 50, 2), at("c", 30, 2), at("d", 45, 3)];
    const [few] = topicEvidence(attempts, 5, 60);
    expect(few).toMatchObject({ students: 4, classAverage: null, reviewSuggested: false });
    expect(few.perStudent.find((p) => p.studentId === "a")).toMatchObject({ results: 2, firstPercent: 40, latestPercent: 80 });
    const [enough] = topicEvidence([...attempts, at("e", 35, 4)], 5, 60);
    expect(enough).toMatchObject({ students: 5, classAverage: 48, reviewSuggested: true });
  });

  it("computes item difficulty and choices only for enough students", () => {
    const responses = ["a", "b", "c", "d", "e"].map((studentId, i) => ({ studentId, itemId: "s1", answer: { choice: i < 3 ? "o1" : "o2" }, finalScore: i < 3 ? 2 : 0 }));
    const [stats] = itemStatistics({ ...content, items: [mc] }, responses, 5);
    expect(stats).toEqual({ itemId: "s1", students: 5, stats: { kind: "choice", correctShare: 60, choices: { o1: 3, o2: 2, o3: 0 }, blank: 0 } });
    expect(itemStatistics({ ...content, items: [mc] }, responses.slice(0, 4), 5)[0].stats).toBeNull();
  });

  it("keeps formative retention separate, 90 days by default", () => {
    expect(DEFAULT_QUIZ_RETENTION_DAYS).toBe(90);
    expect([undefined, "29", "30", "365", "366", "x"].map((v) => parseQuizRetentionDays(v))).toEqual([90, 90, 30, 365, 90, 90]);
  });
});
