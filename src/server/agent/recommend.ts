// The rule-based strategy recommendation (pure, deterministic), shared by the strategy tool and
// session plans. Kept in its own module so tools and plans import it without a cycle.
import type { AgentStrategy, DecisionRationale } from "@/lib/agent";
import type { TeachingMethod } from "@/lib/persona";
import type { RunEvidence } from "./types";

const LOW_RANGES = new Set(["%0-39", "%40-59"]);

/** The strategy closest to each persona teaching method. */
export const METHOD_STRATEGY: Record<TeachingMethod, AgentStrategy> = {
  socratic: "socratic",
  step_by_step: "scaffolded_hints",
  error_analysis: "scaffolded_hints",
  scientific_inquiry: "socratic",
  exam_strategy: "self_check",
  argumentation: "socratic",
};

/**
 * The rule-based recommendation (deterministic): low recent results → concept review (or
 * scaffolded hints); a request to practise with a quiz available → self-check; matching teacher
 * sources → source-guided; otherwise the persona's method, otherwise the first allowed strategy.
 */
export function recommendStrategy(allowed: AgentStrategy[], evidence: RunEvidence, personaMethod: TeachingMethod): { strategy: AgentStrategy; rationale: DecisionRationale[] } {
  const pick = (candidates: AgentStrategy[]) => candidates.find((c) => allowed.includes(c));
  const latest = evidence.performance?.[0];
  if (latest && LOW_RANGES.has(latest.range)) {
    const strategy = pick(["concept_review", "scaffolded_hints"]);
    if (strategy) return { strategy, rationale: ["low_recent_results"] };
  }
  if (evidence.askedPractice && evidence.quizzes?.some((q) => q.attemptsLeft === null || q.attemptsLeft > 0)) {
    const strategy = pick(["self_check"]);
    if (strategy) return { strategy, rationale: ["student_asked_practice"] };
  }
  if (evidence.sources?.length) {
    const strategy = pick(["source_guided"]);
    if (strategy) return { strategy, rationale: ["sources_available"] };
  }
  const byMethod = pick([METHOD_STRATEGY[personaMethod]]);
  if (byMethod) return { strategy: byMethod, rationale: ["persona_method"] };
  return { strategy: allowed[0], rationale: ["no_evidence_default"] };
}
