import { describe, expect, it } from "vitest";
import {
  DEFAULT_PLATFORM_POLICY,
  HARD_MAX,
  effectiveLimits,
  estimateTurnCost,
  formatUsd,
  normalizeOverrides,
  normalizePlatformPolicy,
  teacherMaximum,
} from "./usage";

describe("platform policy", () => {
  it("falls back to the agreed defaults when nothing is stored", () => {
    expect(normalizePlatformPolicy(undefined)).toEqual(DEFAULT_PLATFORM_POLICY);
    // Phase 5 decision: 30 photos per student and 150 per class per day.
    expect(DEFAULT_PLATFORM_POLICY.defaults).toMatchObject({ studentImagesPerDay: 30, classImagesPerDay: 150 });
  });

  it("repairs stored values: integers only, defaults ≤ ceilings ≤ the hard maximum", () => {
    const policy = normalizePlatformPolicy({
      defaults: { classMessagesPerDay: 900, studentMessagesPerDay: "x", classImagesPerDay: 0 },
      ceilings: { classMessagesPerDay: 600, studentMessagesPerDay: 10_000, studentImagesPerDay: 2.5 },
    });
    expect(policy.ceilings.classMessagesPerDay).toBe(600);
    expect(policy.defaults.classMessagesPerDay).toBe(600);
    expect(policy.ceilings.studentMessagesPerDay).toBe(HARD_MAX.studentMessagesPerDay);
    expect(policy.defaults.studentMessagesPerDay).toBe(DEFAULT_PLATFORM_POLICY.defaults.studentMessagesPerDay);
    expect(policy.ceilings.studentImagesPerDay).toBe(DEFAULT_PLATFORM_POLICY.ceilings.studentImagesPerDay);
    expect(policy.defaults.classImagesPerDay).toBe(DEFAULT_PLATFORM_POLICY.defaults.classImagesPerDay);
  });
});

describe("class limits", () => {
  const policy = DEFAULT_PLATFORM_POLICY;

  it("uses the class's own value, else the default, never above the ceiling", () => {
    const limits = effectiveLimits(policy, { studentMessagesPerDay: 10, classMessagesPerDay: 99_999 });
    expect(limits.studentMessagesPerDay).toBe(10);
    expect(limits.classMessagesPerDay).toBe(policy.ceilings.classMessagesPerDay);
    expect(limits.classImagesPerDay).toBe(policy.defaults.classImagesPerDay);
  });

  it("drops malformed stored overrides", () => {
    expect(normalizeOverrides({ studentMessagesPerDay: 5, classMessagesPerDay: -1, studentVoicePerDay: "7", other: 3 })).toEqual({
      studentMessagesPerDay: 5,
    });
  });

  it("lets a teacher go up to the default, or keep a higher value an admin approved", () => {
    expect(teacherMaximum(policy, {}, "classMessagesPerDay")).toBe(400);
    expect(teacherMaximum(policy, { classMessagesPerDay: 200 }, "classMessagesPerDay")).toBe(400);
    expect(teacherMaximum(policy, { classMessagesPerDay: 700 }, "classMessagesPerDay")).toBe(700);
    expect(teacherMaximum(policy, { classMessagesPerDay: 5000 }, "classMessagesPerDay")).toBe(1000);
  });
});

describe("cost estimate", () => {
  it("prices tokens by model and audio by minute (assumed list prices)", () => {
    // 1M input + 100k output on Sonnet 5.5: $2 + $1.
    expect(estimateTurnCost({ model: "claude-sonnet-5-5", inputTokens: 1_000_000, outputTokens: 100_000, recordingSeconds: 0, spokenChars: 0 })).toBeCloseTo(3);
    expect(estimateTurnCost({ model: "claude-haiku-5-5", inputTokens: 1_000_000, outputTokens: 0, recordingSeconds: 0, spokenChars: 0 })).toBeCloseTo(0.1);
    // Unknown models are priced like the default model, never as free.
    expect(estimateTurnCost({ model: "baska-model", inputTokens: 1_000_000, outputTokens: 0, recordingSeconds: null, spokenChars: null })).toBeCloseTo(2);
    // 60 s transcribed + 840 characters spoken (≈ 1 minute): $0.003 + $0.015.
    expect(estimateTurnCost({ model: null, inputTokens: null, outputTokens: null, recordingSeconds: 60, spokenChars: 840 })).toBeCloseTo(0.018);
  });

  it("formats small amounts without pretending precision", () => {
    expect(formatUsd(0)).toBe("$0");
    expect(formatUsd(0.004)).toBe("<$0,01");
    expect(formatUsd(12.5)).toBe("$12,50");
  });
});
