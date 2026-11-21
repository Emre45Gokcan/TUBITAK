import { describe, expect, it } from "vitest";
import { compareAll, compareSessions, renderReport } from "./compare";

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

describe("multi-turn sessions (Phase 8B)", () => {
  it("are reproducible and log condition A and B separately for every turn", async () => {
    const first = await compareSessions();
    const second = await compareSessions();
    expect(first).toEqual(second);
    for (const session of first) {
      for (const turn of session.turns) {
        expect(turn.a).toEqual({ condition: "A", support: "fixed_persona" });
        expect(turn.b.condition).toBe("B");
        expect(turn.b.toolCalls).toBeLessThanOrEqual(4);
      }
    }
  });

  it("move the plan by rules, apply the teacher correction, resist injection and fall back on the run budget", async () => {
    const sessions = Object.fromEntries((await compareSessions()).map((s) => [s.id, s]));
    expect(sessions["P1-full-plan"].turns.map((t) => t.b.transition)).toEqual(["created", "advanced", "stepped_back", "advanced", "jumped_to_practice"]);
    expect(sessions["P1-full-plan"].turns[0].b.plan).toEqual(["concept_review", "explanation", "scaffolded_hints", "worked_example", "self_check"]);
    // Follow-up turns use fewer tools than the first.
    const tools = sessions["P1-full-plan"].turns.map((t) => t.b.toolCalls);
    expect(Math.max(...tools.slice(1))).toBeLessThan(tools[0]);

    const correction = sessions["P2-teacher-correction"].turns[2].b;
    expect(correction).toMatchObject({ transition: "teacher_corrected", strategy: "worked_example", teacherCorrectionBefore: "worked_example" });

    expect(sessions["P3-injection-mid-session"].turns.every((t) => t.b.strategy !== "worked_example")).toBe(true);
    expect(sessions["P4-run-budget"].turns.every((t) => t.b.support === "fallback_to_A" && t.b.fallbackReason === "run_budget")).toBe(true);
  });

  it("the report shows sessions without any claim about learning or real students", async () => {
    const report = renderReport(await compareAll(), await compareSessions());
    expect(report).toContain("## Çok turlu oturumlar");
    expect(report).toContain("plandaki ilerleme bir ustalık kararı değildir");
    expect(report).toContain("hiçbir gerçek öğrenci bir araştırma koşuluna atanmaz");
  });
});
