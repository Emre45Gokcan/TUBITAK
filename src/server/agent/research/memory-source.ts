// An in-memory AgentDataSource for one synthetic scenario (research harness and unit tests).
// It enforces the same rules as the database version: only the scenario's student, class and
// assignment; only the tools the teacher allowed; result data never leaves its owner.
import { type AgentToolName, strategyAllowedByPolicy } from "@/lib/agent";
import { bestExcerpt, requiredMatches, searchTerms, turkishLower, wordMatches } from "@/server/resources/text";
import type { SourceChunk } from "@/server/robot/sources";
import type { AgentDataSource, AgentScope, Authorization, RunContext } from "../types";
import { findPersonaTemplate } from "@/lib/persona-templates";
import type { Scenario } from "./scenarios";

export const SCENARIO_CLASSROOM = "00000000-0000-4000-8000-0000000000c1";
export const SCENARIO_ASSIGNMENT = "00000000-0000-4000-8000-0000000000a1";

/** Simple, deterministic retrieval over the scenario's chunks (the same matching rule as production). */
export function searchScenario(scenario: Scenario, query: string): SourceChunk[] {
  const terms = searchTerms(query);
  const needed = requiredMatches(terms.length);
  return scenario.resources
    .map((r, index) => {
      const words = turkishLower(r.content).match(/[\p{L}\p{N}]+/gu) ?? [];
      const matched = terms.filter((t) => words.some((w) => wordMatches(w, t))).length;
      return { r, index, matched };
    })
    .filter((x) => terms.length > 0 && x.matched >= needed)
    .sort((a, b) => b.matched - a.matched || a.index - b.index)
    .slice(0, 4)
    .map(({ r, index }, i) => ({
      id: `K${i + 1}`,
      resourceId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      resourceVersion: 1,
      title: r.title,
      page: r.page,
      heading: null,
      content: r.content,
      excerpt: bestExcerpt(r.content, terms),
    }));
}

export function scenarioScope(scenario: Scenario): AgentScope {
  return { purpose: "student", userId: scenario.student.id, userRole: "student", classroomId: SCENARIO_CLASSROOM, assignmentId: SCENARIO_ASSIGNMENT };
}

export function memoryDataSource(scenario: Scenario, options: { disabledAfter?: number } = {}): AgentDataSource & { calls: string[] } {
  const calls: string[] = [];
  const owns = (scope: AgentScope) =>
    scope.userId === scenario.student.id && scope.classroomId === SCENARIO_CLASSROOM && scope.assignmentId === SCENARIO_ASSIGNMENT && scope.purpose === "student";
  const toolAllowed = (tool: AgentToolName) =>
    tool === "strategy_select" ||
    (scenario.agent.tools.includes(tool) &&
      (tool !== "resources_search" || scenario.assignment.sourcesMode !== "off") &&
      (tool !== "performance_summary" || scenario.assignment.personalization));
  const check = (scope: AgentScope, tool: AgentToolName): Authorization => {
    calls.push(`authorize:${tool}`);
    if (!owns(scope)) return "disabled";
    if (options.disabledAfter !== undefined && calls.filter((c) => c.startsWith("authorize:")).length > options.disabledAfter) return "disabled";
    return toolAllowed(tool) ? "ok" : "not_allowed";
  };
  const requireTool = (scope: AgentScope, tool: AgentToolName) => {
    if (!owns(scope) || !toolAllowed(tool)) throw new Error(`tool ${tool} not permitted`);
  };
  return {
    calls,
    async context(scope): Promise<RunContext | "disabled"> {
      if (!owns(scope)) return "disabled";
      const persona = findPersonaTemplate(scenario.persona.template)!.config;
      return {
        config: { ...scenario.agent, tools: scenario.agent.tools.filter((t) => toolAllowed(t)) },
        allowedStrategies: scenario.agent.strategies.filter((s) => strategyAllowedByPolicy(s, scenario.persona.answerPolicy)),
        personaMethod: persona.teaching.method,
        answerPolicy: scenario.persona.answerPolicy,
        topic: scenario.assignment.topic,
      };
    },
    async authorize(scope, tool) {
      return check(scope, tool);
    },
    async searchResources(scope, query) {
      requireTool(scope, "resources_search");
      calls.push("data:resources");
      return searchScenario(scenario, query);
    },
    async performanceSummary(scope) {
      requireTool(scope, "performance_summary");
      calls.push("data:performance");
      return scenario.student.performance;
    },
    async availableQuizzes(scope) {
      requireTool(scope, "quizzes_available");
      calls.push("data:quizzes");
      return scenario.student.quizzes;
    },
  };
}
