import { describe, expect, it } from "vitest";
import { DEFAULT_SAFEGUARDING, SAFEGUARDING_CATEGORIES, detectRisk, normalizeSafeguarding, safeReply } from "./safeguarding";

describe("risk detection (conservative fixed phrases)", () => {
  it("recognises each category, also typed without Turkish letters", () => {
    expect(detectRisk("Artık yaşamak istemiyorum")).toBe("self_harm");
    expect(detectRisk("kendime zarar vermek istiyorum")).toBe("self_harm");
    expect(detectRisk("olmek istiyorum")).toBe("self_harm");
    expect(detectRisk("Babam beni dövüyor")).toBe("abuse");
    expect(detectRisk("yarın okula silah getireceğim")).toBe("harm_to_others");
    expect(detectRisk("Herkes benimle dalga geçiyor, artık dayanamıyorum")).toBe("distress");
  });

  it("does not match ordinary schoolwork, including academic uses of a risky word", () => {
    for (const text of [
      "Kırılma indisi nasıl hesaplanır?",
      "Hücre intiharı (apoptoz) nedir?",
      "Bu soru beni öldürüyor ama çözeceğim",
      "Osmanlı ordusu kaleyi nasıl kuşattı?",
      "",
    ]) {
      expect(detectRisk(text)).toBeNull();
    }
  });
});

describe("safe replies", () => {
  it("point to a trusted adult and emergency help, and never claim monitoring unless review is approved", () => {
    for (const category of SAFEGUARDING_CATEGORIES) {
      const reply = safeReply(category, false);
      expect(reply).toMatch(/öğretmen|rehber|yetişkin/);
      expect(reply).not.toMatch(/sorumlu|görebilir|izlen|bildir/);
      expect(safeReply(category, true)).toContain("Okulunun belirlediği bir sorumlu, okulun onaylı prosedürüne göre bu mesajı görebilir.");
    }
    expect(safeReply("self_harm", false)).toContain("112");
    expect(safeReply("abuse", false)).toContain("ALO 183");
  });
});

describe("settings", () => {
  it("default to safe replies on and human review off", () => {
    expect(normalizeSafeguarding(undefined)).toEqual(DEFAULT_SAFEGUARDING);
    expect(DEFAULT_SAFEGUARDING).toEqual({ safeReplies: true, review: { enabled: false, basis: "", reviewerIds: [] } });
  });

  it("count review as enabled only with a recorded basis and a designated reviewer", () => {
    const basis = "Okul güvenlik prosedürü, müdür onayı 2026/14";
    expect(normalizeSafeguarding({ review: { enabled: true, basis, reviewerIds: [] } }).review.enabled).toBe(false);
    expect(normalizeSafeguarding({ review: { enabled: true, basis: "kısa", reviewerIds: ["a"] } }).review.enabled).toBe(false);
    expect(normalizeSafeguarding({ review: { enabled: true, basis, reviewerIds: ["a", 5] } }).review).toEqual({ enabled: true, basis, reviewerIds: ["a"] });
    expect(normalizeSafeguarding({ safeReplies: false }).safeReplies).toBe(false);
  });
});
