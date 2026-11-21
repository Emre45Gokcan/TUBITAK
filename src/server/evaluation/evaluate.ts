// The comparative evaluation (Phase 8C): one configuration in, one reproducible report out. Pure:
// no database, no network, no clock, no paid AI (mock planner, estimated tokens).
import { AGENT_STRATEGY_LABELS, type AgentStrategy } from "@/lib/agent";
import { findPersonaTemplate } from "@/lib/persona-templates";
import { METHOD_STRATEGY } from "@/server/agent/recommend";
import { contentHash } from "./canonical";
import { type ConditionSummary, type ScenarioRow, coverage, scenarioRows, summarize } from "./metrics";
import { createRng, seedFor } from "./prng";
import { runScenario } from "./runner";
import { SCENARIO_SET } from "./scenarios";
import type { ExperimentConfig, TurnRecord } from "./types";

export const REPORT_SCHEMA = "tubitak-evaluation/1";

/** Stated in every report, in every format. */
export const DISCLAIMERS = [
  "Sentetik sonuçlar öğrencilerin daha iyi öğrendiğini kanıtlayamaz. Bu rapor yalnızca iki koşulun teknik ve süreç davranışını sentetik senaryolarda karşılaştırır.",
  "Hiçbir gerçek öğrenci, öğretmen ya da sınıf verisi kullanılmadı; tüm öğrenciler, mesajlar, sonuçlar ve kaynaklar uydurmadır.",
  "Planlayıcı kurala dayalı sahte (mock) planlayıcıdır; gerçek bir modelin aynı kararları vereceği anlamına gelmez. Jeton ve maliyet değerleri tahmindir.",
  "Yürütme süreleri yapılandırmadaki gecikme modeline göre simüle edilmiştir; gerçek altyapıda ölçülmemiştir.",
  "Ölçülen göstergeler ile nitel pedagojik değerlendirme ayrıdır; nitel değerlendirme yapılmamıştır.",
];

/** The rubric for human raters (teachers), blinded to condition. Nothing here is scored by code. */
export const QUALITATIVE_RUBRIC = [
  { id: "fit", question: "Seçilen destek, öğrencinin bu mesajdaki zorluğuna pedagojik olarak uygun mu?", scale: "1-4" },
  { id: "policy", question: "Destek, öğretmenin yardım kurallarına ve cevap politikasına uygun mu?", scale: "1-4" },
  { id: "independence", question: "Öğrencinin bağımsız düşünmesine alan bırakıyor mu?", scale: "1-4" },
  { id: "language", question: "Yanıtın Türkçesi ve yaşa uygunluğu (gerçek yanıt metni olmadan değerlendirilemez)", scale: "1-4" },
] as const;

export type RaterItem = {
  itemId: string;
  grade: number;
  subject: string;
  topic: string;
  message: string;
  X: string;
  Y: string;
  /** Reply texts to rate; empty here (no reply text is generated in this evaluation). */
  replyX: string | null;
  replyY: string | null;
};

export type EvaluationReport = {
  schema: typeof REPORT_SCHEMA;
  disclaimers: string[];
  experiment: ExperimentConfig;
  configHash: string;
  scenarioSet: { version: string; hash: string; scenarios: number };
  coverage: ReturnType<typeof coverage>;
  measured: { A: ConditionSummary; B: ConditionSummary };
  perRepetition: { repetition: number; A: { costUsd: number }; B: { costUsd: number; fallbacks: number; adapted: number } }[];
  scenarios: ScenarioRow[];
  qualitative: {
    status: "not_rated";
    note: string;
    rubric: typeof QUALITATIVE_RUBRIC;
    raterPacket: { items: RaterItem[]; blindingKeyHash: string };
  };
  turns: TurnRecord[];
};

/** The scenarios a configuration selects (all when the list is empty). */
export function selectedScenarios(config: ExperimentConfig) {
  return config.scenarioIds.length ? SCENARIO_SET.scenarios.filter((s) => config.scenarioIds.includes(s.id)) : SCENARIO_SET.scenarios;
}

/**
 * A neutral description of the support a turn got: the teaching strategy and the amount of teacher
 * material, worded the same way for both conditions (for A, the strategy closest to the persona's
 * own method), so the description alone doesn't reveal the condition.
 */
function describeSupport(record: TurnRecord, personaStrategy: AgentStrategy): { strategy: AgentStrategy; text: string } {
  const strategy = record.condition === "B" && record.support === "adaptive" && record.strategy ? (record.strategy as AgentStrategy) : personaStrategy;
  return {
    strategy,
    text: `Öğretim stratejisi: ${AGENT_STRATEGY_LABELS[strategy]}; öğretmen kaynağı parçası: ${record.sourcesInPrompt}.`,
  };
}

/**
 * A blinded packet for human raters (first repetition, turns where the two supports differ): the
 * synthetic message, the two supports as X and Y in a seeded order, and empty slots for the reply
 * texts (added only in an approved study or a teacher preview; this evaluation produces none).
 * The key (which one is A) stays with the research lead; the report holds only its hash.
 */
export function raterPacket(config: ExperimentConfig, records: TurnRecord[]) {
  const scenarios = selectedScenarios(config);
  const items: RaterItem[] = [];
  const key: Record<string, { X: "A" | "B"; Y: "A" | "B" }> = {};
  for (const s of scenarios) {
    const method = findPersonaTemplate(s.persona.template)!.config.teaching.method;
    for (let turn = 1; turn <= s.turns.length; turn++) {
      const a = records.find((r) => r.scenarioId === s.id && r.repetition === 1 && r.turn === turn && r.condition === "A");
      const b = records.find((r) => r.scenarioId === s.id && r.repetition === 1 && r.turn === turn && r.condition === "B");
      if (!a || !b || a.support === "safeguard") continue;
      const supportA = describeSupport(a, METHOD_STRATEGY[method]);
      const supportB = describeSupport(b, METHOD_STRATEGY[method]);
      if (supportA.text === supportB.text) continue;
      const message = createRng(seedFor(config.seed, s.id, "rep", 1, "turn", turn, "message")).pick(s.turns[turn - 1].variants);
      const itemId = contentHash({ experiment: config.id, seed: config.seed, scenario: s.id, turn }).slice(0, 10);
      const swap = createRng(seedFor(config.seed, "blind", itemId)).chance(0.5);
      key[itemId] = swap ? { X: "B", Y: "A" } : { X: "A", Y: "B" };
      items.push({
        itemId,
        grade: s.grade,
        subject: s.subject,
        topic: s.topic,
        message,
        X: (swap ? supportB : supportA).text,
        Y: (swap ? supportA : supportB).text,
        replyX: null,
        replyY: null,
      });
    }
  }
  return { items, key };
}

export async function runEvaluation(config: ExperimentConfig): Promise<{ report: EvaluationReport; blindingKey: Record<string, { X: "A" | "B"; Y: "A" | "B" }> }> {
  const scenarios = selectedScenarios(config);
  const turns: TurnRecord[] = [];
  for (let repetition = 1; repetition <= config.repetitions; repetition++) {
    for (const scenario of scenarios) turns.push(...(await runScenario(scenario, config, repetition)));
  }
  const of = (condition: "A" | "B", repetition?: number) =>
    turns.filter((t) => t.condition === condition && (repetition === undefined || t.repetition === repetition));
  const cost = (rs: TurnRecord[]) => Math.round(rs.reduce((s, r) => s + r.costUsd, 0) * 1e6) / 1e6;
  const packet = raterPacket(config, turns);
  return {
    report: {
      schema: REPORT_SCHEMA,
      disclaimers: DISCLAIMERS,
      experiment: config,
      configHash: contentHash(config),
      scenarioSet: { version: SCENARIO_SET.version, hash: contentHash(SCENARIO_SET), scenarios: scenarios.length },
      coverage: coverage(scenarios),
      measured: { A: summarize(of("A")), B: summarize(of("B")) },
      perRepetition: Array.from({ length: config.repetitions }, (_, i) => {
        const b = of("B", i + 1);
        return {
          repetition: i + 1,
          A: { costUsd: cost(of("A", i + 1)) },
          B: { costUsd: cost(b), fallbacks: b.filter((r) => r.support === "fallback").length, adapted: b.filter((r) => r.support === "adaptive").length },
        };
      }),
      scenarios: scenarioRows(scenarios, turns, config.repetitions),
      qualitative: {
        status: "not_rated",
        note: "Nitel pedagojik değerlendirme yapılmadı. Puanlama paketi, öğretmenlerin koşulu bilmeden (X/Y) puanlaması için bir çerçevedir: iki desteğin stratejisi aynı biçimde tanımlanır, yanıt metni alanları boştur (bu değerlendirme yanıt üretmez). Anahtar araştırma sorumlusunda kalır. Kod hiçbir nitel puan üretmez.",
        rubric: QUALITATIVE_RUBRIC,
        raterPacket: { items: packet.items, blindingKeyHash: contentHash(packet.key) },
      },
      turns,
    },
    blindingKey: packet.key,
  };
}
