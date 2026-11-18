import { describe, expect, it } from "vitest";
import { type ResultRow, summarizeTopics, supportSuggestions } from "./insights";

let n = 0;
const result = (studentId: string, topic: string, score: number, date: string, subject = "matematik"): ResultRow => ({
  id: `r${++n}`,
  studentId,
  studentName: `Öğrenci ${studentId}`,
  title: `Ölçme ${n}`,
  subject,
  topic,
  score,
  maxScore: 100,
  date,
});

describe("summarizeTopics", () => {
  it("groups by subject and topic (case-insensitive) with counts, average and range spread", () => {
    const summary = summarizeTopics([
      result("a", "Eğim", 30, "2026-10-01"),
      result("b", "eğim", 85, "2026-10-02"),
      result("a", "Eğim", 55, "2026-10-20"),
      result("a", "Hücre", 70, "2026-10-05", "biyoloji"),
    ]);
    expect(summary).toEqual([
      {
        subject: "biyoloji",
        topic: "Hücre",
        results: 1,
        students: 1,
        averagePercent: 70,
        latestDate: "2026-10-05",
        ranges: { "%0-39": 0, "%40-59": 0, "%60-79": 1, "%80-100": 0 },
      },
      {
        subject: "matematik",
        topic: "Eğim",
        results: 3,
        students: 2,
        averagePercent: 56.7,
        latestDate: "2026-10-20",
        ranges: { "%0-39": 1, "%40-59": 1, "%60-79": 0, "%80-100": 1 },
      },
    ]);
  });
});

describe("supportSuggestions", () => {
  it("never suggests anything from a single low result", () => {
    expect(supportSuggestions([result("a", "Eğim", 5, "2026-10-01")])).toEqual([]);
  });

  it("suggests support for a student whose last two results in a topic are low, with all the evidence", () => {
    const rows = [result("a", "Eğim", 80, "2026-09-01"), result("a", "Eğim", 40, "2026-10-01"), result("a", "Eğim", 35, "2026-10-15")];
    const [suggestion] = supportSuggestions(rows);
    expect(suggestion).toMatchObject({ scope: "student", topic: "Eğim", student: { id: "a" } });
    expect(suggestion.reason).toMatch(/Son iki sonuç %40 ve %35/);
    expect(suggestion.evidence.map((e) => e.percent)).toEqual([80, 40, 35]);
  });

  it("does not suggest support when only one of the last two is low", () => {
    expect(supportSuggestions([result("a", "Eğim", 30, "2026-10-01"), result("a", "Eğim", 60, "2026-10-15")])).toEqual([]);
  });

  it("suggests a class review when at least five students' latest results average low, using latest results only", () => {
    const rows = [
      result("a", "Eğim", 90, "2026-09-01"),
      result("a", "Eğim", 40, "2026-10-01"),
      ...["b", "c", "d", "e"].map((id) => result(id, "Eğim", 50, "2026-10-01")),
    ];
    const suggestions = supportSuggestions(rows);
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]).toMatchObject({ scope: "class", student: null });
    expect(suggestions[0].reason).toMatch(/5 öğrencinin .* ortalaması %48 \(kural: en az 5 öğrenci/);
    expect(suggestions[0].evidence.map((e) => e.studentId).sort()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("needs results from at least five students for a class suggestion by default", () => {
    const four = ["a", "b", "c", "d"].map((id) => result(id, "Eğim", 10, "2026-10-01"));
    expect(supportSuggestions(four)).toEqual([]);
  });

  it("follows a class's own rules", () => {
    const rows = [
      ...["a", "b", "c", "d", "e"].map((id) => result(id, "Eğim", 65, "2026-10-01")),
      result("a", "Eğim", 55, "2026-10-08"),
    ];
    expect(supportSuggestions(rows)).toEqual([]);
    const strict = { studentMinResults: 2, studentBelowPercent: 70, classMinStudents: 5, classBelowPercent: 70 };
    expect(supportSuggestions(rows, strict).map((s) => [s.scope, s.student?.id ?? null])).toEqual([
      ["class", null],
      ["student", "a"],
    ]);
  });
});
