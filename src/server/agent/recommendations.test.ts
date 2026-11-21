import { describe, expect, it } from "vitest";
import { type DecisionStat, RECOMMENDATION_MIN_STUDENTS, draftRecommendations } from "./recommendations";

const stat = (studentId: string, extra: Partial<DecisionStat> = {}): DecisionStat => ({
  studentId,
  outcome: "adapted",
  fallbackReason: null,
  strategy: "concept_review",
  rationale: ["low_recent_results"],
  plan: { transition: "created", signal: "plan_start" },
  review: null,
  ...extra,
});
const students = (n: number, extra: Partial<DecisionStat> = {}) => Array.from({ length: n }, (_, i) => stat(`ogrenci-${i}`, extra));

describe("draft recommendations", () => {
  it("describe a group only when at least the minimum number of distinct students is involved", () => {
    expect(RECOMMENDATION_MIN_STUDENTS).toBe(5);
    // Four students, many decisions each: still no recommendation (no small groups).
    const four = Array.from({ length: 20 }, (_, i) => stat(`ogrenci-${i % 4}`));
    expect(draftRecommendations(four, 5).map((d) => d.kind)).not.toContain("topic_review");
    const five = draftRecommendations(students(5), 5);
    expect(five.map((d) => d.kind)).toContain("topic_review");
    expect(five[0].evidence).toEqual({ students: 5 });
  });

  it("hold no names or individual results, and say that nothing changes automatically", () => {
    const drafts = draftRecommendations(
      [
        ...students(6),
        ...students(5, { strategy: "socratic", plan: { transition: "stayed", signal: "asked_practice" }, rationale: [] }),
        ...Array.from({ length: 3 }, (_, i) => stat(`r-${i}`, { review: { verdict: "rejected", correctedStrategy: null } })),
        ...Array.from({ length: 3 }, (_, i) => stat(`c-${i}`, { review: { verdict: "corrected", correctedStrategy: "worked_example" } })),
      ],
      5,
    );
    expect(drafts.map((d) => d.kind)).toEqual(["topic_review", "practice_without_quiz", "teacher_corrections", "teacher_rejections"]);
    for (const d of drafts) {
      expect(d.text).toContain("hiçbir şey otomatik değiştirilmez");
      expect(d.text).not.toMatch(/ogrenci-|r-0|c-0/);
      expect(Object.values(d.evidence).every((v) => typeof v === "number")).toBe(true);
    }
    expect(drafts.find((d) => d.kind === "teacher_corrections")!.text).toContain("ajan stratejilerini ya da kurallarını kendisi değiştirmez");
  });

  it("flag a high fallback share with its most common reason", () => {
    const stats = [...students(6), ...Array.from({ length: 6 }, (_, i) => stat(`f-${i}`, { outcome: "fallback", fallbackReason: "budget", strategy: null, rationale: [], plan: null }))];
    const draft = draftRecommendations(stats, 5).find((d) => d.kind === "high_fallback")!;
    expect(draft.text).toContain("%50");
    expect(draft.text).toContain("günlük ajan bütçesi doldu");
    expect(draftRecommendations(students(3), 5)).toEqual([]);
  });
});
