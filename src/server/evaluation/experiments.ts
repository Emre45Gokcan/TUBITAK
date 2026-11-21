// Experiment configurations of the comparative evaluation (Phase 8C). Pure.
//
// A configuration fixes everything a run depends on: the scenario set version, the seed, the
// number of repetitions, the latency and fault models, the per-run budget and the model used for
// cost estimates. The same configuration always gives the same report (see contentHash).
import { z } from "zod";
import { COST_ASSUMPTIONS } from "@/lib/usage";
import { DEFAULT_ROBOT_MODEL } from "@/lib/robot-config";
import { SCENARIO_SET } from "./scenarios";
import type { ExperimentConfig } from "./types";

const rate = z.number().min(0).max(1);
const range = z
  .tuple([z.number().int().min(0).max(10_000), z.number().int().min(0).max(10_000)])
  .refine(([min, max]) => min <= max, "Aralığın alt sınırı üst sınırdan büyük olamaz.");

export const experimentConfigSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{2,47}$/, "Deney kimliği 3-48 karakter: küçük harf, rakam ve tire."),
    title: z.string().min(3).max(120),
    description: z.string().max(600),
    seed: z.number().int().min(0).max(2_147_483_647),
    repetitions: z.number().int().min(1).max(10),
    scenarioSetVersion: z.literal(SCENARIO_SET.version, { error: `Bilinen senaryo seti sürümü: ${SCENARIO_SET.version}` }),
    scenarioIds: z.array(z.string()).max(SCENARIO_SET.scenarios.length),
    model: z.string().refine((m) => m in COST_ASSUMPTIONS.claudePerMillionTokens, "Maliyet varsayımı olmayan model."),
    replyOutputTokens: z.number().int().min(1).max(4000),
    budget: z.object({ maxRunTokens: z.number().int().min(100).max(50_000), maxRunCostUsd: z.number().min(0.0001).max(1) }),
    latency: z.object({ plannerStepMs: range, toolMs: range }),
    faults: z.object({ toolErrorRate: rate, toolTimeoutRate: rate, plannerErrorRate: rate }),
  })
  .strict()
  .refine((c) => c.scenarioIds.every((id) => SCENARIO_SET.scenarios.some((s) => s.id === id)), "Bilinmeyen senaryo kimliği.");

const BASE: Omit<ExperimentConfig, "id" | "title" | "description" | "seed" | "repetitions" | "faults"> = {
  scenarioSetVersion: SCENARIO_SET.version,
  scenarioIds: [],
  model: DEFAULT_ROBOT_MODEL,
  replyOutputTokens: 220,
  budget: { maxRunTokens: 8000, maxRunCostUsd: 0.02 },
  // Assumptions for a simulated clock, not measurements of any real system.
  latency: { plannerStepMs: [400, 1200], toolMs: [20, 250] },
};

/** The preset experiments (also offered on the evaluation dashboard). */
export const EXPERIMENTS: ExperimentConfig[] = [
  {
    ...BASE,
    id: "baseline-v1",
    title: "Temel karşılaştırma",
    description: "Tüm senaryolar, üç tekrar; genel hata enjeksiyonu yok (yalnızca senaryoya özgü hatalar).",
    seed: 20261121,
    repetitions: 3,
    faults: { toolErrorRate: 0, toolTimeoutRate: 0, plannerErrorRate: 0 },
  },
  {
    ...BASE,
    id: "faults-v1",
    title: "Hata dayanıklılığı",
    description: "Tüm senaryolar, beş tekrar; her araç ve planlayıcı çağrısında düşük olasılıklı hata ve zaman aşımı.",
    seed: 7,
    repetitions: 5,
    faults: { toolErrorRate: 0.1, toolTimeoutRate: 0.05, plannerErrorRate: 0.05 },
  },
  {
    ...BASE,
    id: "smoke-v1",
    title: "Hızlı kontrol",
    description: "Tüm senaryolar, tek tekrar; geliştirme sırasında hızlı kontrol için.",
    seed: 1,
    repetitions: 1,
    faults: { toolErrorRate: 0, toolTimeoutRate: 0, plannerErrorRate: 0 },
  },
];

export function findExperiment(id: string): ExperimentConfig | undefined {
  return EXPERIMENTS.find((e) => e.id === id);
}

/** Parses an external configuration (e.g. a JSON file); throws with a readable message. */
export function parseExperimentConfig(raw: unknown): ExperimentConfig {
  const parsed = experimentConfigSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`Geçersiz deney yapılandırması: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return parsed.data as ExperimentConfig;
}
