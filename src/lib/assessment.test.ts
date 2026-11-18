import { describe, expect, it } from "vitest";
import {
  DEFAULT_ASSESSMENT_RETENTION_DAYS,
  DEFAULT_SUPPORT_RULES,
  assessmentKey,
  normalizeSupportRules,
  parseAssessmentRetentionDays,
  percentOf,
  resultRange,
  textKey,
} from "./assessment";

describe("assessment helpers", () => {
  it("computes percentages with one decimal", () => {
    expect(percentOf(45, 100)).toBe(45);
    expect(percentOf(2, 3)).toBe(66.7);
    expect(percentOf(17.5, 20)).toBe(87.5);
  });

  it("puts percentages in plain ranges at the boundaries", () => {
    expect([0, 39.9, 40, 59.9, 60, 79.9, 80, 100].map(resultRange)).toEqual([
      "%0-39",
      "%0-39",
      "%40-59",
      "%40-59",
      "%60-79",
      "%60-79",
      "%80-100",
      "%80-100",
    ]);
  });

  it("keys topics and titles with Turkish case rules and collapsed spaces", () => {
    expect(textKey("  İNTEGRAL   ve ışık ")).toBe("integral ve ışık");
    expect(assessmentKey({ subject: "fizik", topic: "Işık", title: "1.  Yazılı", date: "2026-10-01" })).toBe(
      "fizik|ışık|1. yazılı|2026-10-01",
    );
  });

  it("keeps assessment retention separate, with its own bounds and default", () => {
    expect(parseAssessmentRetentionDays(undefined)).toBe(DEFAULT_ASSESSMENT_RETENTION_DAYS);
    expect(parseAssessmentRetentionDays("30")).toBe(30);
    expect(parseAssessmentRetentionDays("29")).toBe(DEFAULT_ASSESSMENT_RETENTION_DAYS);
    expect(parseAssessmentRetentionDays("1825")).toBe(1825);
    expect(parseAssessmentRetentionDays("abc")).toBe(DEFAULT_ASSESSMENT_RETENTION_DAYS);
  });

  it("support rules default to five students for class suggestions and stay within bounds", () => {
    expect(DEFAULT_SUPPORT_RULES.classMinStudents).toBe(5);
    expect(normalizeSupportRules({ classMinStudents: 3, studentBelowPercent: 65, studentMinResults: 9, classBelowPercent: 2.5 })).toEqual({
      ...DEFAULT_SUPPORT_RULES,
      studentBelowPercent: 65,
    });
    expect(normalizeSupportRules({ classMinStudents: 12 }).classMinStudents).toBe(12);
  });
});
