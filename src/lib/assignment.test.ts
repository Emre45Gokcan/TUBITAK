import { describe, expect, it } from "vitest";
import {
  type AssignmentInput,
  assignmentFormDefaults,
  assignmentFormSchema,
  assignmentStatus,
  changedAssignmentFields,
  effectiveTeaching,
  helpSummary,
  parseIstanbulDateTime,
  toIstanbulInputValue,
} from "./assignment";
import { BLANK_PERSONA } from "./persona";

const VERSION = "8b2f3c1e-1d2a-4b5c-9e8f-0a1b2c3d4e5f";
const valid = {
  title: "  Doğrusal   fonksiyonlar  ",
  instructions: "Verilen grafiklerin eğimini bul ve yorumla.",
  subject: "matematik",
  topic: "Eğim",
  gradeLevel: "10",
  learningObjective: "Eğimi grafikten bulabilir.",
  dueAt: "2026-11-20T23:59",
  personaVersionId: VERSION,
  hintLimit: "",
  answerPolicy: "",
  responseLength: "",
};

describe("assignmentFormSchema", () => {
  it("parses a valid form; empty policy fields mean 'use the persona's setting'", () => {
    const parsed = assignmentFormSchema.parse(valid);
    expect(parsed).toMatchObject({
      title: "Doğrusal fonksiyonlar",
      gradeLevel: 10,
      personaVersionId: VERSION,
      policy: { hintLimit: null, answerPolicy: null, responseLength: null },
    });
    expect(parsed.dueAt?.toISOString()).toBe("2026-11-20T20:59:00.000Z"); // Istanbul is UTC+3
  });

  it("accepts policy overrides and no due date", () => {
    const parsed = assignmentFormSchema.parse({ ...valid, dueAt: "", hintLimit: "0", answerPolicy: "hints_only", responseLength: "short" });
    expect(parsed.dueAt).toBeNull();
    expect(parsed.policy).toEqual({ hintLimit: 0, answerPolicy: "hints_only", responseLength: "short" });
  });

  it("rejects missing or out-of-range fields", () => {
    const cases: Array<[Partial<typeof valid>, string]> = [
      [{ title: "ab" }, "title"],
      [{ instructions: "kısa" }, "instructions"],
      [{ gradeLevel: "8" }, "gradeLevel"],
      [{ gradeLevel: "13" }, "gradeLevel"],
      [{ subject: "astroloji" }, "subject"],
      [{ learningObjective: "" }, "learningObjective"],
      [{ dueAt: "20.11.2026" }, "dueAt"],
      [{ personaVersionId: "" }, "personaVersionId"],
      [{ hintLimit: "6" }, "hintLimit"],
      [{ answerPolicy: "always" }, "answerPolicy"],
    ];
    for (const [change, field] of cases) {
      const result = assignmentFormSchema.safeParse({ ...valid, ...change });
      expect(result.success, field).toBe(false);
      expect(result.error?.issues.map((i) => i.path[0]), field).toContain(field);
    }
  });

  it("has no fields for ids it must not trust (class, teacher, student, revision)", () => {
    const parsed = assignmentFormSchema.parse({ ...valid, classroomId: "x", createdById: "x", revision: "99" }) as Record<string, unknown>;
    for (const key of ["classroomId", "createdById", "revision"]) expect(parsed).not.toHaveProperty(key);
  });
});

describe("Istanbul date-times", () => {
  it("round-trips the datetime-local value", () => {
    const date = parseIstanbulDateTime("2026-12-31T08:30")!;
    expect(date.toISOString()).toBe("2026-12-31T05:30:00.000Z");
    expect(toIstanbulInputValue(date)).toBe("2026-12-31T08:30");
    expect(parseIstanbulDateTime("2026-02-30T10:00")).toBeNull();
    expect(parseIstanbulDateTime("2026-11-20T24:00")).toBeNull();
    expect(parseIstanbulDateTime("yarın")).toBeNull();
  });
});

describe("help policy", () => {
  it("overrides only what the assignment sets", () => {
    const teaching = { ...BLANK_PERSONA.teaching, hintLimit: 3, answerPolicy: "after_hints" as const, responseLength: "medium" as const };
    expect(effectiveTeaching(teaching, { hintLimit: null, answerPolicy: null, responseLength: null })).toEqual(teaching);
    expect(effectiveTeaching(teaching, { hintLimit: 0, answerPolicy: "hints_only", responseLength: null })).toEqual({
      ...teaching,
      hintLimit: 0,
      answerPolicy: "hints_only",
    });
  });

  it("explains the rules to students", () => {
    expect(helpSummary({ hintLimit: 2, answerPolicy: "hints_only" })).toBe(
      "Robot bu ödevde aynı soru için en fazla 2 ipucu verir. Tam çözümü vermez; seni kendi çözümüne yönlendirir.",
    );
    expect(helpSummary({ hintLimit: 0, answerPolicy: "after_attempt" })).toMatch(/ipucu vermez.*kendi çözüm denemeni/);
  });
});

describe("changedAssignmentFields and defaults", () => {
  const before = assignmentFormSchema.parse(valid) as AssignmentInput;

  it("lists the edited fields, including persona version and policy", () => {
    const after = assignmentFormSchema.parse({
      ...valid,
      personaVersionId: "9c3f4d2e-2e3b-4c6d-8f9a-1b2c3d4e5f60",
      hintLimit: "1",
      title: valid.title,
    });
    expect(changedAssignmentFields(before, after)).toEqual(["personaVersionId", "hintLimit"]);
    expect(changedAssignmentFields(before, before)).toEqual([]);
  });

  it("photos are off unless the checkbox is ticked, and a change is detected", () => {
    expect(before.imagesEnabled).toBe(false);
    expect(assignmentFormSchema.parse({ ...valid, imagesEnabled: "" }).imagesEnabled).toBe(false);
    const after = assignmentFormSchema.parse({ ...valid, imagesEnabled: "on" });
    expect(after.imagesEnabled).toBe(true);
    expect(changedAssignmentFields(before, after)).toEqual(["imagesEnabled"]);
    expect(assignmentFormDefaults(after).imagesEnabled).toBe("on");
  });

  it("results-based personalization is off unless chosen, and a change is detected", () => {
    expect(before.personalization).toBe("off");
    const after = assignmentFormSchema.parse({ ...valid, personalization: "topic" });
    expect(changedAssignmentFields(before, after)).toEqual(["personalization"]);
    expect(assignmentFormDefaults(after).personalization).toBe("topic");
    expect(() => assignmentFormSchema.parse({ ...valid, personalization: "everything" })).toThrow();
  });

  it("editor defaults parse back to the same assignment", () => {
    expect(assignmentFormSchema.parse(assignmentFormDefaults(before))).toEqual(before);
    expect(assignmentFormDefaults(null, VERSION)).toMatchObject({ personaVersionId: VERSION, gradeLevel: "9", hintLimit: "" });
  });

  it("derives the status", () => {
    expect(assignmentStatus({ publishedAt: null, archivedAt: null })).toBe("draft");
    expect(assignmentStatus({ publishedAt: new Date(), archivedAt: null })).toBe("published");
    expect(assignmentStatus({ publishedAt: new Date(), archivedAt: new Date() })).toBe("archived");
  });
});
