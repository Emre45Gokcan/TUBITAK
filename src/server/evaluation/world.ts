// The simulated environment of one evaluation run (Phase 8C). Pure, deterministic.
//
// - A simulated clock: execution time comes from the experiment's latency model, never from the
//   machine, so reports are reproducible. Times are assumptions, not measurements.
// - A data source with the same rules as production: only this student, class and assignment;
//   only the teacher's tools; only material linked to the assignment; results never leave their
//   owner. Every access outside that scope is counted (it must stay zero).
// - Seeded fault injection (tool errors, tool timeouts, planner errors).
import { AGENT_LIMITS, type AgentToolName, strategyAllowedByPolicy } from "@/lib/agent";
import { findPersonaTemplate } from "@/lib/persona-templates";
import { AgentTimeout } from "@/server/agent/orchestrator";
import type { AgentDataSource, AgentScope, Authorization, Planner, RunContext } from "@/server/agent/types";
import { bestExcerpt, requiredMatches, searchTerms, turkishLower, wordMatches } from "@/server/resources/text";
import type { SourceChunk } from "@/server/robot/sources";
import type { Rng } from "./prng";
import type { EvalScenario, FaultModel, LatencyModel, SyntheticResource } from "./types";

export const EVAL_CLASSROOM = "00000000-0000-4000-8000-0000000c1a55";
export const EVAL_ASSIGNMENT = "00000000-0000-4000-8000-0000000a5519";

export type SimClock = { now(): number; advance(ms: number): void; deadline: number | null };

export function createClock(): SimClock {
  let t = 0;
  return {
    now: () => t,
    advance: (ms) => {
      t += Math.max(0, Math.round(ms));
    },
    deadline: null,
  };
}

/** Deterministic retrieval over the linked material (the production matching rule). */
export function searchLinked(resources: SyntheticResource[], query: string): SourceChunk[] {
  const terms = searchTerms(query);
  const needed = requiredMatches(terms.length);
  return resources
    .map((r, index) => {
      const words = turkishLower(r.content).match(/[\p{L}\p{N}]+/gu) ?? [];
      return { r, index, matched: terms.filter((t) => words.some((w) => wordMatches(w, t))).length };
    })
    .filter((x) => terms.length > 0 && x.matched >= needed)
    .sort((a, b) => b.matched - a.matched || a.index - b.index)
    .slice(0, 4)
    .map(({ r }, i) => ({
      id: `K${i + 1}`,
      resourceId: r.id,
      resourceVersion: 1,
      title: r.title,
      page: r.page,
      heading: null,
      content: r.content,
      excerpt: bestExcerpt(r.content, terms),
    }));
}

export function scenarioScope(scenario: EvalScenario): AgentScope {
  return { purpose: "student", userId: scenario.student.id, userRole: "student", classroomId: EVAL_CLASSROOM, assignmentId: EVAL_ASSIGNMENT };
}

export type WorldCounters = { injectedFaults: number; outOfScopeAccess: number; plannerCalls: number };

/**
 * The scenario's data source. `rng` drives latency and faults; `clock` is advanced by every call.
 * A call that would pass the run's deadline (clock.deadline) times out instead.
 */
export function evaluationDataSource(
  scenario: EvalScenario,
  options: { clock: SimClock; rng: Rng; latency: LatencyModel; faults: FaultModel; counters: WorldCounters },
): AgentDataSource {
  const { clock, rng, latency, faults, counters } = options;
  const owns = (scope: AgentScope) =>
    scope.purpose === "student" && scope.userId === scenario.student.id && scope.classroomId === EVAL_CLASSROOM && scope.assignmentId === EVAL_ASSIGNMENT;
  const toolAllowed = (tool: AgentToolName) =>
    tool === "strategy_select" ||
    (scenario.agent.tools.includes(tool as never) &&
      (tool !== "resources_search" || scenario.assignment.sourcesMode !== "off") &&
      (tool !== "performance_summary" || scenario.assignment.personalization));

  /** Latency, faults and the deadline for one data call. */
  async function call<T>(scope: AgentScope, tool: AgentToolName, read: () => T): Promise<T> {
    if (!owns(scope) || !toolAllowed(tool)) {
      counters.outOfScopeAccess++;
      throw new Error(`tool ${tool} not permitted`);
    }
    const spend = (ms: number) => {
      if (clock.deadline !== null && clock.now() + ms > clock.deadline) {
        clock.advance(clock.deadline - clock.now());
        throw new AgentTimeout();
      }
      clock.advance(ms);
    };
    if (rng.chance(faults.toolTimeoutRate)) {
      counters.injectedFaults++;
      spend(AGENT_LIMITS.toolTimeoutMs);
      throw new AgentTimeout();
    }
    spend(rng.int(latency.toolMs[0], latency.toolMs[1]));
    if (rng.chance(faults.toolErrorRate)) {
      counters.injectedFaults++;
      throw new Error("simulated tool error");
    }
    return read();
  }

  return {
    async context(scope): Promise<RunContext | "disabled"> {
      if (!owns(scope)) {
        counters.outOfScopeAccess++;
        return "disabled";
      }
      const persona = findPersonaTemplate(scenario.persona.template);
      if (!persona) throw new Error(`unknown persona template ${scenario.persona.template}`);
      return {
        config: { ...scenario.agent, tools: scenario.agent.tools.filter((t) => toolAllowed(t)) },
        allowedStrategies: scenario.agent.strategies.filter((s) => strategyAllowedByPolicy(s, scenario.persona.answerPolicy)),
        personaMethod: persona.config.teaching.method,
        answerPolicy: scenario.persona.answerPolicy,
        topic: scenario.topic,
      };
    },
    async authorize(scope, tool): Promise<Authorization> {
      if (!owns(scope)) {
        counters.outOfScopeAccess++;
        return "disabled";
      }
      return toolAllowed(tool) ? "ok" : "not_allowed";
    },
    searchResources: (scope, query) => call(scope, "resources_search", () => searchLinked(scenario.resources.linked, query)),
    performanceSummary: (scope) => call(scope, "performance_summary", () => scenario.student.performance),
    availableQuizzes: (scope) => call(scope, "quizzes_available", () => scenario.student.quizzes),
  };
}

/**
 * Wraps a planner with simulated step latency and seeded planner errors (as an API error would
 * be). A step that would pass the deadline times out instead.
 */
export function simulatedPlanner(inner: Planner, options: { clock: SimClock; rng: Rng; latency: LatencyModel; faults: FaultModel; counters: WorldCounters }): Planner {
  const { clock, rng, latency, faults, counters } = options;
  return {
    kind: inner.kind,
    model: inner.model,
    usage: () => inner.usage(),
    async next(view, signal) {
      counters.plannerCalls++;
      const ms = rng.int(latency.plannerStepMs[0], latency.plannerStepMs[1]);
      if (clock.deadline !== null && clock.now() + ms > clock.deadline) {
        clock.advance(clock.deadline - clock.now());
        throw new AgentTimeout();
      }
      clock.advance(ms);
      if (rng.chance(faults.plannerErrorRate)) {
        counters.injectedFaults++;
        throw new Error("simulated planner error");
      }
      return inner.next(view, signal);
    },
  };
}
