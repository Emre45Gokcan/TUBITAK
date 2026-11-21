import { describe, expect, it } from "vitest";
import { fillTrend, istanbulDate, istanbulDayStart, parseAnalyticsFilters, resolveDateRange, share, weekStart } from "./analytics";
import { parseRetentionDays } from "./privacy";

// 2026-11-05 12:00 in Istanbul.
const NOW = new Date("2026-11-05T09:00:00Z");

describe("Istanbul days", () => {
  it("uses Istanbul midnight, not UTC", () => {
    expect(istanbulDate(new Date("2026-11-04T21:30:00Z"))).toBe("2026-11-05"); // 00:30 in Istanbul
    expect(istanbulDate(new Date("2026-11-04T20:59:59Z"))).toBe("2026-11-04");
    expect(istanbulDayStart("2026-11-05")?.toISOString()).toBe("2026-11-04T21:00:00.000Z");
    expect(istanbulDayStart("2026-02-30")).toBeNull();
    expect(istanbulDayStart("5.11.2026")).toBeNull();
  });

  it("finds the Monday of a week", () => {
    expect(weekStart("2026-11-05")).toBe("2026-11-02"); // Thursday → Monday
    expect(weekStart("2026-11-02")).toBe("2026-11-02");
    expect(weekStart("2026-11-08")).toBe("2026-11-02"); // Sunday
  });
});

describe("resolveDateRange", () => {
  it("defaults to the last 30 days including today", () => {
    const range = resolveDateRange(undefined, undefined, NOW);
    expect(range).toMatchObject({ from: "2026-10-07", to: "2026-11-05", days: 30, bucket: "day", problem: null });
    expect(range.start.toISOString()).toBe("2026-10-06T21:00:00.000Z");
    expect(range.end.toISOString()).toBe("2026-11-05T21:00:00.000Z"); // exclusive: next Istanbul midnight
  });

  it("accepts a valid range and switches to weeks above 62 days", () => {
    expect(resolveDateRange("2026-11-01", "2026-11-01", NOW)).toMatchObject({ days: 1, bucket: "day" });
    expect(resolveDateRange("2026-08-01", "2026-11-05", NOW)).toMatchObject({ days: 97, bucket: "week" });
  });

  it("falls back to the default with a reason for bad input", () => {
    expect(resolveDateRange("2026-11-10", "2026-11-01", NOW).problem).toMatch(/Bitiş tarihi/);
    expect(resolveDateRange("dün", undefined, NOW).problem).toMatch(/biçimi/);
    expect(resolveDateRange("2024-01-01", "2026-11-05", NOW).problem).toMatch(/366/);
    expect(resolveDateRange("2024-01-01", "2026-11-05", NOW).days).toBe(30);
  });
});

describe("fillTrend", () => {
  it("adds zero days so gaps show", () => {
    const points = fillTrend({ from: "2026-11-01", to: "2026-11-04", bucket: "day" }, [
      { bucket: "2026-11-02", studentMessages: 3, conversations: 1 },
    ]);
    expect(points.map((p) => [p.bucket, p.studentMessages])).toEqual([
      ["2026-11-01", 0],
      ["2026-11-02", 3],
      ["2026-11-03", 0],
      ["2026-11-04", 0],
    ]);
  });

  it("buckets by Monday-starting weeks", () => {
    const points = fillTrend({ from: "2026-10-01", to: "2026-10-20", bucket: "week" }, []);
    expect(points.map((p) => p.bucket)).toEqual(["2026-09-28", "2026-10-05", "2026-10-12", "2026-10-19"]);
  });
});

describe("share", () => {
  it("always shows the denominator", () => {
    expect(share(3, 12)).toBe("3 / 12 (%25)");
    expect(share(0, 0)).toBe("—");
  });
});

describe("parseAnalyticsFilters", () => {
  it("keeps valid filters and ignores malformed ones", () => {
    const id = "4b6f2a2e-8c1d-4f8e-9a51-1f0c2b3d4e5f";
    expect(parseAnalyticsFilters({ ogrenci: "abcXYZ_09", odev: id, persona: "varsayilan", sayfa: "2" }, NOW)).toMatchObject({
      studentId: "abcXYZ_09",
      assignment: id,
      persona: "default",
      page: 2,
      conversationPage: 1,
    });
    const junk = parseAnalyticsFilters({ ogrenci: "x' or 1=1 --", odev: "nope", persona: ["a", "b"], sayfa: "-4" }, NOW);
    expect(junk).toMatchObject({ studentId: null, assignment: null, persona: null, page: 1 });
    expect(parseAnalyticsFilters({ odev: "genel" }, NOW).assignment).toBe("general");
  });
});

describe("parseRetentionDays", () => {
  it("accepts 1-365 whole days and falls back otherwise", () => {
    expect(parseRetentionDays("7")).toBe(7);
    expect(parseRetentionDays(undefined)).toBe(30);
    for (const bad of ["0", "366", "2.5", "otuz", ""]) expect(parseRetentionDays(bad), bad).toBe(30);
    expect(parseRetentionDays("abc", 14)).toBe(14);
  });
});
