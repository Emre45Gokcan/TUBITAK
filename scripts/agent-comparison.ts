// Writes the synthetic comparison of fixed-persona and adaptive agent support (Phases 8A–8B).
// Pure and deterministic: mock planner, synthetic scenarios, no database, no network, no cost.
// Run: npm run research:agent
import { writeFileSync } from "node:fs";
import path from "node:path";
import { compareAll, compareSessions, renderReport } from "../src/server/agent/research/compare";

const results = await compareAll();
const sessions = await compareSessions();
const dir = path.join("Docs", "research");
writeFileSync(path.join(dir, "agent-comparison-synthetic.md"), renderReport(results, sessions));
writeFileSync(path.join(dir, "agent-comparison-synthetic.json"), `${JSON.stringify({ scenarios: results, sessions }, null, 2)}\n`);
console.log(`${results.length} senaryo ve ${sessions.length} çok turlu oturum karşılaştırıldı → ${dir}/agent-comparison-synthetic.{md,json}`);
