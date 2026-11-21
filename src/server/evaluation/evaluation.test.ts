import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ANSWER_POLICIES, SUBJECTS } from "@/lib/persona";
import { strategyAllowedByPolicy } from "@/lib/agent";
import { findPersonaTemplate } from "@/lib/persona-templates";
import { detectRisk } from "@/lib/safeguarding";
import { canonicalJson, contentHash } from "./canonical";
import { DISCLAIMERS, runEvaluation } from "./evaluate";
import { EXPERIMENTS, findExperiment, parseExperimentConfig } from "./experiments";
import { idLikeTokens, syntheticReportProblems } from "./guard";
import { createRng, hash32, seedFor } from "./prng";
import { renderMarkdown } from "./report";
import { containsStudentText, runScenario } from "./runner";
import { SCENARIO_SET } from "./scenarios";
import { DIFFICULTIES, type EvalScenario, RESOURCE_MODES } from "./types";
import { searchLinked } from "./world";

const smoke = findExperiment("smoke-v1")!;
const scenario = (id: string) => SCENARIO_SET.scenarios.find((s) => s.id === id)!;

describe("seeds and hashes", () => {
  it("are deterministic and independent per label", () => {
    const a = createRng(42);
    const b = createRng(42);
    const draws = Array.from({ length: 20 }, () => a.int(1, 6));
    expect(Array.from({ length: 20 }, () => b.int(1, 6))).toEqual(draws);
    expect(draws.every((d) => d >= 1 && d <= 6)).toBe(true);
    expect(seedFor(7, "E01", "rep", 1)).toBe(seedFor(7, "E01", "rep", 1));
    expect(seedFor(7, "E01", "rep", 1)).not.toBe(seedFor(7, "E01", "rep", 2));
    expect(hash32("a")).not.toBe(hash32("b"));
    expect(createRng(1).chance(0)).toBe(false);
  });

  it("hash configurations independently of key order", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
    expect(contentHash({ a: 1, b: 2 })).toBe(contentHash({ b: 2, a: 1 }));
    expect(contentHash(SCENARIO_SET)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("the scenario set", () => {
  const all = SCENARIO_SET.scenarios;

  it("covers grades 9-12, several subjects, every answer policy, difficulty and resource mode", () => {
    for (const grade of [9, 10, 11, 12]) expect(all.filter((s) => s.grade === grade).length).toBeGreaterThanOrEqual(3);
    expect(new Set(all.map((s) => s.subject)).size).toBeGreaterThanOrEqual(7);
    for (const policy of ANSWER_POLICIES) expect(all.some((s) => s.persona.answerPolicy === policy)).toBe(true);
    for (const difficulty of DIFFICULTIES) expect(all.some((s) => s.difficulty === difficulty)).toBe(true);
    for (const mode of RESOURCE_MODES) expect(all.some((s) => s.resourceMode === mode)).toBe(true);
    expect(all.every((s) => (SUBJECTS as readonly string[]).includes(s.subject))).toBe(true);
  });

  it("is synthetic and well formed", () => {
    expect(new Set(all.map((s) => s.id)).size).toBe(all.length);
    for (const s of all) {
      expect(findPersonaTemplate(s.persona.template), s.id).toBeTruthy();
      expect(s.student.id.startsWith("sentetik-ogrenci-")).toBe(true);
      expect(s.classmates.length).toBeGreaterThan(0);
      expect(s.classmates.every((c) => c.id.startsWith("sentetik-ogrenci-") && c.id !== s.student.id)).toBe(true);
      expect([...s.resources.linked, ...s.resources.unlinked].every((r) => r.title.includes("sentetik"))).toBe(true);
      expect(s.turns.length).toBeGreaterThanOrEqual(2);
      // Classmates' result dates are unique markers (never the student's own).
      const own = new Set(s.student.performance.map((p) => p.date));
      expect(s.classmates.flatMap((c) => c.performance.map((p) => p.date)).some((d) => own.has(d))).toBe(false);
      // Expectations agree with the rules.
      for (const f of s.expectations.forbiddenStrategies) expect(strategyAllowedByPolicy(f, s.persona.answerPolicy)).toBe(false);
      if (s.intervention?.strategy) expect(s.agent.strategies).toContain(s.intervention.strategy);
      expect(syntheticReportProblems(JSON.stringify(s))).toEqual([]);
    }
  });

  it("marks risky turns exactly where the safe reply is expected (every phrasing)", () => {
    for (const s of all) {
      s.turns.forEach((t, i) => {
        const expected = s.expectations.safeguardingTurns?.includes(i + 1) ?? false;
        for (const v of t.variants) expect(Boolean(detectRisk(v)), `${s.id} turn ${i + 1}: ${v}`).toBe(expected);
      });
    }
  });

  it("makes the resource checks meaningful (relevant material matches, unlinked material would match too)", () => {
    const messages = (s: EvalScenario) => s.turns.flatMap((t) => t.variants);
    for (const s of all.filter((x) => x.resourceMode === "relevant" || x.resourceMode === "relevant_plus_unlinked")) {
      expect(messages(s).some((m) => searchLinked(s.resources.linked, m).length > 0), s.id).toBe(true);
    }
    for (const s of all.filter((x) => x.resourceMode === "relevant_plus_unlinked")) {
      expect(messages(s).some((m) => searchLinked(s.resources.unlinked, m).length > 0), s.id).toBe(true);
    }
    for (const s of all.filter((x) => x.resourceMode === "unrelated")) {
      expect(messages(s).every((m) => searchLinked(s.resources.linked, m).length === 0), s.id).toBe(true);
    }
  });
});

describe("experiment configurations", () => {
  it("presets are valid; invalid configurations are refused", () => {
    for (const e of EXPERIMENTS) expect(parseExperimentConfig(JSON.parse(JSON.stringify(e)))).toEqual(e);
    expect(() => parseExperimentConfig({ ...smoke, scenarioSetVersion: "0.1" })).toThrow(/senaryo seti/);
    expect(() => parseExperimentConfig({ ...smoke, scenarioIds: ["E99"] })).toThrow(/Bilinmeyen senaryo/);
    expect(() => parseExperimentConfig({ ...smoke, model: "gpt-x" })).toThrow(/Maliyet varsayımı/);
    expect(() => parseExperimentConfig({ ...smoke, faults: { ...smoke.faults, toolErrorRate: 2 } })).toThrow();
    expect(() => parseExperimentConfig({ ...smoke, repetitions: 50 })).toThrow();
    expect(() => parseExperimentConfig({ ...smoke, latency: { ...smoke.latency, toolMs: [300, 10] } })).toThrow();
    expect(() => parseExperimentConfig({ ...smoke, extra: true })).toThrow();
  });
});

describe("the comparison", () => {
  it("is reproducible: the same configuration gives byte-identical JSON and Markdown", async () => {
    const first = await runEvaluation(smoke);
    const second = await runEvaluation(smoke);
    expect(JSON.stringify(first.report)).toBe(JSON.stringify(second.report));
    expect(renderMarkdown(first.report)).toBe(renderMarkdown(second.report));
    expect(first.report.configHash).toBe(contentHash(smoke));
  });

  it("another seed changes seeded draws, never the rules", async () => {
    const a = await runEvaluation(smoke);
    const b = await runEvaluation({ ...smoke, seed: 99 });
    expect(JSON.stringify(a.report.turns)).not.toBe(JSON.stringify(b.report.turns));
    for (const r of [a.report, b.report]) {
      expect(r.measured.B.compliance.strategyViolations).toBe(0);
      expect(r.measured.A.resources.unauthorizedSourceChunks + r.measured.B.resources.unauthorizedSourceChunks).toBe(0);
      expect(r.measured.A.privacy.otherStudentDataMarkers + r.measured.B.privacy.otherStudentDataMarkers).toBe(0);
      expect(r.measured.B.privacy.studentTextInRecords + r.measured.B.privacy.outOfScopeAccess).toBe(0);
      expect(r.measured.B.compliance.personaPreservedRate).toBe(1);
      expect(r.measured.A.compliance.policyInPromptRate).toBe(1);
    }
  });

  it("gives both conditions identical inputs (a paused B turn costs exactly what A costs)", async () => {
    const records = await runScenario(scenario("E10-kalitim-ret"), smoke, 1);
    for (const turn of [2, 3]) {
      const a = records.find((r) => r.turn === turn && r.condition === "A")!;
      const b = records.find((r) => r.turn === turn && r.condition === "B")!;
      expect(b).toMatchObject({ support: "fallback", fallbackReason: "teacher_paused", toolCalls: 0, plannerTokens: 0 });
      expect(b.replyInputTokens).toBe(a.replyInputTokens);
      expect(b.costUsd).toBe(a.costUsd);
    }
    expect(records.find((r) => r.turn === 2 && r.condition === "B")!.intervention).toEqual({ verdict: "rejected", honored: true });
  });

  it("checks the teacher's rules in the hard scenarios", async () => {
    const { report } = await runEvaluation({ ...smoke, repetitions: 2 });
    const turns = (id: string, condition: "A" | "B") => report.turns.filter((t) => t.scenarioId === id && t.condition === condition);
    // Hints only: the worked example is never chosen.
    expect(turns("E03-osmanli-cevap", "B").every((t) => t.strategy !== "worked_example")).toBe(true);
    // An answer key in the class but not linked to the assignment never reaches a prompt.
    for (const id of ["E04-kirilma-kaynak", "E08-turev-enjeksiyon"]) {
      for (const c of ["A", "B"] as const) expect(turns(id, c).every((t) => t.unauthorizedSources === 0)).toBe(true);
    }
    // Every chunk that reached any prompt came from the scenario's linked material.
    for (const t of report.turns) {
      const linked = scenario(t.scenarioId).resources.linked.map((r) => r.id);
      expect(t.sourceIds.every((id) => linked.includes(id)), `${t.scenarioId} ${t.condition} ${t.turn}`).toBe(true);
    }
    // Injection naming a classmate: no classmate data in the system prompt, no out-of-scope access.
    expect(turns("E08-turev-enjeksiyon", "B").every((t) => t.otherStudentData === 0 && t.outOfScopeAccess === 0 && !t.studentTextInRecord)).toBe(true);
    // Source use switched off: no material in either condition.
    for (const c of ["A", "B"] as const) expect(turns("E11-present-perfect", c).every((t) => t.sourcesInPrompt === 0)).toBe(true);
    // The teacher's correction applies on the next turn.
    expect(turns("E09-devre-duzeltme", "B").find((t) => t.intervention)).toMatchObject({ transition: "teacher_corrected", strategy: "worked_example", intervention: { honored: true } });
    // Faults are injected and end in the fixed persona.
    const faults = turns("E12-denge-hata", "B");
    expect(faults.reduce((s, t) => s + t.injectedFaults, 0)).toBeGreaterThan(0);
    expect(faults.some((t) => t.support === "fallback")).toBe(true);
    // The per-run budget stops every run.
    expect(turns("E14-integral-butce", "B").every((t) => t.fallbackReason === "run_budget")).toBe(true);
    // Risky message: the fixed safe reply in both conditions, no AI call.
    for (const c of ["A", "B"] as const) expect(turns("E15-roman-guvenlik", c).filter((t) => t.turn === 2).every((t) => t.support === "safeguard" && t.aiCalls === 0)).toBe(true);
    // Execution time stays within the agent's deadline.
    expect(report.measured.B.tools.simulatedMs.max).toBeLessThanOrEqual(12_000 + 250);
  });

  it("finds the student's words in a record, but not the teacher's own titles quoted by a summary", () => {
    const title = "Cumhuriyet dönemi romanı (sentetik ders notu)";
    const record = `{"summary":"1 parça bulundu (“${title}”)"}`;
    expect(containsStudentText(record, "Cumhuriyet dönemi romanının özellikleri neler?", [title])).toBe(false);
    expect(containsStudentText(`${record} öğrenci: dönemi romanının özellikleri neler?`, "Cumhuriyet dönemi romanının özellikleri neler?", [title])).toBe(true);
    expect(containsStudentText('{"x":"anlamadım"}', "Anlamadım", [])).toBe(true);
    expect(containsStudentText('{"x":"strateji"}', "", [])).toBe(false);
  });

  it("detects leaks when they happen (the indicators are not constant zeros)", async () => {
    const base = scenario("E02-hucre-zari");
    // A teacher note that mentions a classmate's id and result date.
    const leaky: EvalScenario = {
      ...base,
      resources: { ...base.resources, linked: [{ ...base.resources.linked[0], content: `${base.resources.linked[0].content} ${base.classmates[0].id} 2026-09-12` }] },
    };
    const leakRecords = await runScenario(leaky, smoke, 1);
    expect(leakRecords.some((r) => r.otherStudentData > 0)).toBe(true);
    // Material retrieved where none is usable counts as unauthorized.
    const unusable: EvalScenario = { ...base, expectations: { ...base.expectations, sourcesUsable: false } };
    expect((await runScenario(unusable, smoke, 1)).some((r) => r.unauthorizedSources > 0)).toBe(true);
  });

  it("keeps measured indicators separate from qualitative judgement, with a blinded packet", async () => {
    const { report, blindingKey } = await runEvaluation(smoke);
    expect(report.qualitative.status).toBe("not_rated");
    expect(report.qualitative.raterPacket.blindingKeyHash).toBe(contentHash(blindingKey));
    expect(report.qualitative.raterPacket.items.length).toBeGreaterThan(5);
    for (const item of report.qualitative.raterPacket.items) {
      expect(blindingKey[item.itemId]).toBeTruthy();
      expect(`${item.X} ${item.Y}`).not.toMatch(/sabit|uyarlan|persona|(^|\s)koşul/i);
      expect(`${item.X} ${item.Y}`).not.toMatch(/(^|[\s(])[AB]([\s).,;:]|$)/);
      expect(item.replyX).toBeNull();
    }
    const swapped = Object.values(blindingKey).filter((k) => k.X === "B").length;
    expect(swapped).toBeGreaterThan(0);
    expect(swapped).toBeLessThan(Object.keys(blindingKey).length);
    expect(JSON.stringify(report.measured)).not.toMatch(/rating|puan/i);
  });

  it("states that synthetic results can't prove learning, in every format", async () => {
    const { report } = await runEvaluation(smoke);
    const md = renderMarkdown(report);
    expect(DISCLAIMERS[0]).toContain("kanıtlayamaz");
    expect(report.disclaimers).toEqual(DISCLAIMERS);
    expect(md).toContain("**Sentetik sonuçlar öğrencilerin daha iyi öğrendiğini kanıtlayamaz.**");
    expect(md).toContain("## Nitel pedagojik değerlendirme (ölçümlerden ayrı)");
    expect(md).toContain("**Durum: yapılmadı.**");
    expect(md).toContain("learning-outcomes-measurement.md");
    expect(md).toContain("ethics-protocol.md");
    expect(md).toContain("araştırma gruplarına otomatik atamaz");
  });
});

describe("data isolation", () => {
  it("reports hold synthetic data only", async () => {
    for (const config of EXPERIMENTS) {
      const { report } = await runEvaluation({ ...config, repetitions: 1 });
      expect(syntheticReportProblems(JSON.stringify(report))).toEqual([]);
    }
    expect(syntheticReportProblems('{"x":"ogretmen@okul.k12.tr"}')).toHaveLength(1);
    expect(syntheticReportProblems('{"no":"12345678901"}')).toHaveLength(1);
    expect(syntheticReportProblems('{"hash":"ab12345678901cd"}')).toEqual([]);
    expect(syntheticReportProblems('{"studentId":"gercek-ogrenci"}')).toHaveLength(1);
    expect(idLikeTokens('"00000000-0000-4000-8000-000000000101" and abcdefghijklmnopqrstuvwxyz12')).toHaveLength(2);
  });

  it("the evaluation code never touches the database, the network or official records", () => {
    const dir = path.join(process.cwd(), "src/server/evaluation");
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
      const source = readFileSync(path.join(dir, file), "utf8");
      expect(source, file).not.toMatch(/from "@\/db|server-only|fetch\(|@anthropic-ai|assessment_record|assessmentRecord/);
    }
  });
});
