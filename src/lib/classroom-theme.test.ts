import { describe, expect, it } from "vitest";
import { CLASSROOM_HUES, classroomHue, monogram, classroomStyle } from "./classroom-theme";

describe("classroomHue", () => {
  it("is stable for an id and always one of the palette hues", () => {
    const id = "3f1c2a9e-7b4d-4c1e-9a8f-0d2b6e5c4a31";
    expect(classroomHue(id)).toBe(classroomHue(id));
    for (let i = 0; i < 200; i++) {
      expect(CLASSROOM_HUES).toContain(classroomHue(`class-${i}`));
    }
  });

  it("spreads ids over the palette", () => {
    const seen = new Set(Array.from({ length: 100 }, (_, i) => classroomHue(crypto.randomUUID() + i)));
    expect(seen.size).toBeGreaterThan(CLASSROOM_HUES.length / 2);
  });

  it("exposes the hue as a CSS variable", () => {
    expect(classroomStyle("abc")).toEqual({ "--class-h": classroomHue("abc") });
  });
});

describe("monogram", () => {
  it("takes the first letter or digit of the first two words", () => {
    expect(monogram("9-A Matematik")).toBe("9M");
    expect(monogram("Fizik")).toBe("F");
    expect(monogram("  Biyoloji   kulübü  ileri ")).toBe("BK");
    expect(monogram("(10) Kimya")).toBe("1K");
  });

  it("upper-cases Turkish letters correctly", () => {
    expect(monogram("ileri İngilizce")).toBe("İİ");
    expect(monogram("ıslak çalışma")).toBe("IÇ");
  });

  it("falls back to a placeholder when there is no letter", () => {
    expect(monogram("— !")).toBe("?");
    expect(monogram("")).toBe("?");
  });
});
