// Comparative evaluation of condition A (fixed persona) and condition B (teacher-supervised
// adaptive agent) on the versioned synthetic scenario set (Phase 8C).
// Pure and deterministic: mock planner, synthetic data, no database, no network, no cost.
//
//   npm run research:evaluate                         # every preset → Docs/research/evaluations/
//   npm run research:evaluate -- --experiment faults-v1
//   npm run research:evaluate -- --config my-config.json [--out some/dir]
//   npm run research:evaluate -- --experiment baseline-v1 --write-key /secure/place/key.json
//
// The blinding key of the rater packet is written only with --write-key (keep it away from raters).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { canonicalJson } from "../src/server/evaluation/canonical";
import { runEvaluation } from "../src/server/evaluation/evaluate";
import { EXPERIMENTS, findExperiment, parseExperimentConfig } from "../src/server/evaluation/experiments";
import { syntheticReportProblems } from "../src/server/evaluation/guard";
import { renderMarkdown } from "../src/server/evaluation/report";
import type { ExperimentConfig } from "../src/server/evaluation/types";

const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

let configs: ExperimentConfig[];
const configPath = option("config");
const experimentId = option("experiment");
if (configPath) configs = [parseExperimentConfig(JSON.parse(readFileSync(configPath, "utf8")))];
else if (experimentId) {
  const found = findExperiment(experimentId);
  if (!found) throw new Error(`Bilinmeyen deney: ${experimentId} (seçenekler: ${EXPERIMENTS.map((e) => e.id).join(", ")})`);
  configs = [found];
} else configs = EXPERIMENTS;

const dir = option("out") ?? path.join("Docs", "research", "evaluations");
mkdirSync(dir, { recursive: true });
for (const config of configs) {
  const started = performance.now();
  const { report, blindingKey } = await runEvaluation(config);
  const json = `${JSON.stringify(report, null, 2)}\n`;
  const problems = syntheticReportProblems(json);
  if (problems.length) throw new Error(`Rapor yazılmadı (${config.id}): ${problems.join("; ")}`);
  writeFileSync(path.join(dir, `${config.id}.md`), renderMarkdown(report));
  writeFileSync(path.join(dir, `${config.id}.json`), json);
  const keyPath = option("write-key");
  if (keyPath && configs.length === 1) writeFileSync(keyPath, `${canonicalJson(blindingKey)}\n`);
  const { A, B } = report.measured;
  console.log(
    `${config.id}: ${report.turns.length / 2} tur/koşul; B uyarlanan ${B.adaptation.supports.adaptive ?? 0}, dönüş ${B.adaptation.supports.fallback ?? 0}; ` +
      `maliyet A $${A.cost.estimatedCostUsd.toFixed(4)} / B $${B.cost.estimatedCostUsd.toFixed(4)}; ` +
      `ihlal ${B.compliance.strategyViolations}, yetkisiz kaynak ${A.resources.unauthorizedSourceChunks + B.resources.unauthorizedSourceChunks}, ` +
      `arkadaş verisi ${A.privacy.otherStudentDataMarkers + B.privacy.otherStudentDataMarkers} → ${dir}/${config.id}.{md,json} ` +
      `(${Math.round(performance.now() - started)} ms, bu makinede; raporda yok)`,
  );
}
