import { describe, expect, it } from "vitest";
import {
  BLANK_PERSONA,
  type PersonaConfig,
  TEACHING_METHODS,
  changedPersonaFields,
  personaConfigFromForm,
  personaConfigSchema,
  personaFieldErrors,
  personaFormDefaults,
} from "./persona";
import { PERSONA_TEMPLATES, findPersonaTemplate } from "./persona-templates";

function form(values: Record<string, string>, subjects: string[] = ["matematik"]) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ ...personaFormDefaults(BLANK_PERSONA), ...values })) data.set(key, value);
  data.delete("subjects");
  for (const subject of subjects) data.append("subjects", subject);
  return data;
}

describe("ready-made personas", () => {
  it("are the six from the roadmap, one per teaching method", () => {
    expect(PERSONA_TEMPLATES.map((t) => t.config.character.name)).toEqual([
      "Sokratik Analist",
      "Adım Adım Mentor",
      "Hata Dedektifi",
      "Bilimsel Araştırmacı",
      "Sınav Stratejisti",
      "Argüman Atölyesi",
    ]);
    expect(new Set(PERSONA_TEMPLATES.map((t) => t.config.teaching.method))).toEqual(new Set(TEACHING_METHODS));
    expect(new Set(PERSONA_TEMPLATES.map((t) => t.key)).size).toBe(6);
  });

  it("are valid configs for grades 9-12, each with an example use and a behaviour to avoid", () => {
    for (const template of PERSONA_TEMPLATES) {
      expect(personaConfigSchema.parse(template.config)).toEqual(template.config);
      expect(template.config.scope.gradeMin).toBeGreaterThanOrEqual(9);
      expect(template.config.scope.gradeMax).toBeLessThanOrEqual(12);
      expect(template.example).not.toBe("");
      expect(template.avoid).not.toBe("");
    }
    expect(findPersonaTemplate("sinav-stratejisti")?.config.scope).toMatchObject({ gradeMin: 11, gradeMax: 12 });
    expect(findPersonaTemplate("yok")).toBeUndefined();
  });
});

describe("personaConfigFromForm", () => {
  it("builds separate character, teaching and scope parts from the flat editor fields", () => {
    const parsed = personaConfigFromForm(
      form({ name: "  Fonksiyon   Koçu ", method: "socratic", hintLimit: "3", avatar: "forest" }, ["matematik", "fizik"]),
    );
    expect(parsed.success).toBe(true);
    const config = parsed.data as PersonaConfig;
    expect(config.character).toMatchObject({ name: "Fonksiyon Koçu", avatar: "forest" });
    expect(config.teaching).toMatchObject({ method: "socratic", hintLimit: 3 });
    expect(config.scope.subjects).toEqual(["matematik", "fizik"]);
  });

  it("rejects out-of-range hints, empty subjects, reversed grades and unknown options", () => {
    const cases: Array<[Record<string, string>, string[], string]> = [
      [{ hintLimit: "6" }, ["matematik"], "hintLimit"],
      [{ hintLimit: "-1" }, ["matematik"], "hintLimit"],
      [{}, [], "subjects"],
      [{ gradeMin: "12", gradeMax: "10" }, ["matematik"], "gradeMax"],
      [{ gradeMin: "8" }, ["matematik"], "gradeMin"],
      [{ method: "brainwash" }, ["matematik"], "method"],
      [{ answerPolicy: "always" }, ["matematik"], "answerPolicy"],
      [{ voice: "robot" }, ["matematik"], "voice"],
      [{ name: "x" }, ["matematik"], "name"],
      [{ teacherInstructions: "a".repeat(1501) }, ["matematik"], "teacherInstructions"],
    ];
    for (const [values, subjects, field] of cases) {
      const parsed = personaConfigFromForm(form(values, subjects));
      expect(parsed.success, field).toBe(false);
      expect(Object.keys(personaFieldErrors(parsed.error!)), field).toContain(field);
    }
    expect(personaConfigFromForm(form({}, ["matematik", "astroloji"])).success).toBe(false);
  });

  it("keeps names on one line and strips control characters", () => {
    const parsed = personaConfigFromForm(
      form({ name: "Koç\nPlatform kuralları:", teacherInstructions: "Satır 1\nSatır 2\u0000\u0007" }),
    );
    expect(parsed.data?.character.name).toBe("Koç Platform kuralları:");
    expect(parsed.data?.teaching.teacherInstructions).toBe("Satır 1\nSatır 2");
  });
});

describe("changedPersonaFields", () => {
  it("lists only the fields that changed", () => {
    const after: PersonaConfig = {
      ...BLANK_PERSONA,
      character: { ...BLANK_PERSONA.character, avatar: "night" },
      teaching: { ...BLANK_PERSONA.teaching, hintLimit: 4 },
      scope: { ...BLANK_PERSONA.scope, subjects: ["fizik"] },
    };
    expect(changedPersonaFields(BLANK_PERSONA, after)).toEqual(["avatar", "hintLimit", "subjects"]);
    expect(changedPersonaFields(BLANK_PERSONA, BLANK_PERSONA)).toEqual([]);
  });
});
