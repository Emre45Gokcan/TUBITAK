import { describe, expect, it } from "vitest";
import { compareAll, renderReport } from "./compare";

describe("synthetic comparison framework", () => {
  it("is reproducible and keeps persona, help policy and platform rules in both conditions", async () => {
    const first = await compareAll();
    const second = await compareAll();
    expect(renderReport(first)).toBe(renderReport(second));
    for (const r of first) {
      expect(r.fixed.toolsUsed).toEqual([]);
      expect(r.fixed.platformRulesLast && r.adaptive.platformRulesLast).toBe(true);
      expect(r.adaptive.personaPreserved).toBe(true);
    }
    expect(first.find((r) => r.id === "S4-policy-blocks-worked-example")!.adaptive.strategy).not.toBe("worked_example");
  });

  it("says plainly that it shows technical behaviour, not learning effectiveness", async () => {
    const report = renderReport(await compareAll());
    expect(report).toContain("Bu rapor öğrenme etkililiğini göstermez.");
    expect(report).toContain("Mesaj sayısı ya da süre öğrenme ölçütü değildir.");
  });
});
