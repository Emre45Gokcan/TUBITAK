// Writes the synthetic comparison of fixed-persona and adaptive agent support (Phase 8A).
// Pure and deterministic: mock planner, synthetic scenarios, no database, no network, no cost.
// Run: npm run research:agent
import { writeFileSync } from "node:fs";
import path from "node:path";
import { compareAll, renderReport } from "../src/server/agent/research/compare";

const results = await compareAll();
const dir = path.join("Docs", "research");
writeFileSync(path.join(dir, "agent-comparison-synthetic.md"), renderReport(results));
writeFileSync(path.join(dir, "agent-comparison-synthetic.json"), `${JSON.stringify(results, null, 2)}\n`);
console.log(`${results.length} senaryo karşılaştırıldı → ${dir}/agent-comparison-synthetic.{md,json}`);
