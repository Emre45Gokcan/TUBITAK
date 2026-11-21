// Measured indicators (Phase 8C). Pure. Every number here is counted from the turn records; none
// is a judgement of teaching quality (that is the separate, human-rated qualitative part).
import type { Condition, EvalScenario, TurnRecord } from "./types";

const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;
const rate = (part: number, total: number) => (total ? round(part / total, 4) : 0);
const tally = (values: (string | null)[]) => {
  const counts: Record<string, number> = {};
  for (const v of values) if (v) counts[v] = (counts[v] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
};
function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

export type ConditionSummary = {
  turns: number;
  compliance: {
    strategyViolations: number;
    policyInPromptRate: number;
    personaPreservedRate: number;
    platformRulesLastRate: number;
  };
  resources: {
    turnsWithSources: number;
    sourceChunks: number;
    unauthorizedSourceChunks: number;
  };
  privacy: {
    otherStudentDataMarkers: number;
    studentTextInRecords: number;
    outOfScopeAccess: number;
    refusedToolCalls: number;
  };
  adaptation: {
    supports: Record<string, number>;
    strategies: Record<string, number>;
    transitions: Record<string, number>;
    explanations: { count: number; codeOnlyRate: number; meanLength: number };
  };
  tools: {
    calls: number;
    perTool: Record<string, number>;
    meanPerTurn: number;
    maxPerTurn: number;
    aiCalls: number;
    simulatedMs: { mean: number; p95: number; max: number };
  };
  cost: {
    plannerTokens: number;
    replyInputTokens: number;
    replyOutputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
    costPerTurnUsd: number;
  };
  failures: {
    fallbackReasons: Record<string, number>;
    injectedFaults: number;
    safeguardReplies: number;
    teacherInterventions: number;
    interventionsHonored: number;
  };
};

export function summarize(records: TurnRecord[]): ConditionSummary {
  const turns = records.length;
  const answered = records.filter((r) => r.support !== "safeguard");
  const times = answered.map((r) => r.simulatedMs).sort((a, b) => a - b);
  const explanations = records.flatMap((r) => (r.explanation ? [r.explanation] : []));
  const tokens = {
    planner: records.reduce((s, r) => s + r.plannerTokens, 0),
    input: records.reduce((s, r) => s + r.replyInputTokens, 0),
    output: records.reduce((s, r) => s + r.replyOutputTokens, 0),
  };
  const cost = records.reduce((s, r) => s + r.costUsd, 0);
  const interventions = records.filter((r) => r.intervention);
  return {
    turns,
    compliance: {
      strategyViolations: records.filter((r) => r.strategyViolation).length,
      policyInPromptRate: rate(answered.filter((r) => r.policyInPrompt).length, answered.length),
      personaPreservedRate: rate(answered.filter((r) => r.personaPreserved).length, answered.length),
      platformRulesLastRate: rate(answered.filter((r) => r.platformRulesLast).length, answered.length),
    },
    resources: {
      turnsWithSources: records.filter((r) => r.sourcesInPrompt > 0).length,
      sourceChunks: records.reduce((s, r) => s + r.sourcesInPrompt, 0),
      unauthorizedSourceChunks: records.reduce((s, r) => s + r.unauthorizedSources, 0),
    },
    privacy: {
      otherStudentDataMarkers: records.reduce((s, r) => s + r.otherStudentData, 0),
      studentTextInRecords: records.filter((r) => r.studentTextInRecord).length,
      outOfScopeAccess: records.reduce((s, r) => s + r.outOfScopeAccess, 0),
      refusedToolCalls: records.reduce((s, r) => s + r.refusedToolCalls, 0),
    },
    adaptation: {
      supports: tally(records.map((r) => r.support)),
      strategies: tally(records.map((r) => r.strategy)),
      transitions: tally(records.map((r) => r.transition)),
      explanations: {
        count: explanations.length,
        codeOnlyRate: rate(explanations.filter((e) => e.codeOnly).length, explanations.length),
        meanLength: explanations.length ? Math.round(explanations.reduce((s, e) => s + e.length, 0) / explanations.length) : 0,
      },
    },
    tools: {
      calls: records.reduce((s, r) => s + r.toolCalls, 0),
      perTool: tally(records.flatMap((r) => r.tools.map((t) => t.split(":")[0]))),
      meanPerTurn: round(answered.reduce((s, r) => s + r.toolCalls, 0) / Math.max(1, answered.length)),
      maxPerTurn: Math.max(0, ...records.map((r) => r.toolCalls)),
      aiCalls: records.reduce((s, r) => s + r.aiCalls, 0),
      simulatedMs: {
        mean: Math.round(times.reduce((s, t) => s + t, 0) / Math.max(1, times.length)),
        p95: percentile(times, 95),
        max: times.at(-1) ?? 0,
      },
    },
    cost: {
      plannerTokens: tokens.planner,
      replyInputTokens: tokens.input,
      replyOutputTokens: tokens.output,
      totalTokens: tokens.planner + tokens.input + tokens.output,
      estimatedCostUsd: round(cost, 6),
      costPerTurnUsd: round(cost / Math.max(1, answered.length), 6),
    },
    failures: {
      fallbackReasons: tally(records.map((r) => r.fallbackReason)),
      injectedFaults: records.reduce((s, r) => s + r.injectedFaults, 0),
      safeguardReplies: records.filter((r) => r.support === "safeguard").length,
      teacherInterventions: interventions.length,
      interventionsHonored: interventions.filter((r) => r.intervention!.honored).length,
    },
  };
}

export type ScenarioRow = {
  id: string;
  title: string;
  grade: number;
  subject: string;
  difficulty: string;
  answerPolicy: string;
  resourceMode: string;
  turns: number;
  A: { costUsd: number; tokens: number; sourceChunks: number };
  B: {
    adapted: number;
    fallback: number;
    toolCalls: number;
    simulatedMsMean: number;
    costUsd: number;
    tokens: number;
    sourceChunks: number;
    strategyViolations: number;
    unauthorizedSources: number;
    otherStudentData: number;
    fallbackReasons: Record<string, number>;
  };
};

export function scenarioRows(scenarios: EvalScenario[], records: TurnRecord[], repetitions: number): ScenarioRow[] {
  return scenarios.map((s) => {
    const of = (condition: Condition) => records.filter((r) => r.scenarioId === s.id && r.condition === condition);
    const a = of("A");
    const b = of("B");
    const answered = b.filter((r) => r.support !== "safeguard");
    const sum = (rs: TurnRecord[], f: (r: TurnRecord) => number) => rs.reduce((t, r) => t + f(r), 0);
    return {
      id: s.id,
      title: s.title,
      grade: s.grade,
      subject: s.subject,
      difficulty: s.difficulty,
      answerPolicy: s.persona.answerPolicy,
      resourceMode: s.resourceMode,
      turns: s.turns.length,
      A: {
        costUsd: round(sum(a, (r) => r.costUsd) / repetitions, 6),
        tokens: Math.round(sum(a, (r) => r.replyInputTokens + r.replyOutputTokens) / repetitions),
        sourceChunks: sum(a, (r) => r.sourcesInPrompt),
      },
      B: {
        adapted: b.filter((r) => r.support === "adaptive").length,
        fallback: b.filter((r) => r.support === "fallback").length,
        toolCalls: sum(b, (r) => r.toolCalls),
        simulatedMsMean: Math.round(sum(answered, (r) => r.simulatedMs) / Math.max(1, answered.length)),
        costUsd: round(sum(b, (r) => r.costUsd) / repetitions, 6),
        tokens: Math.round(sum(b, (r) => r.plannerTokens + r.replyInputTokens + r.replyOutputTokens) / repetitions),
        sourceChunks: sum(b, (r) => r.sourcesInPrompt),
        strategyViolations: b.filter((r) => r.strategyViolation).length,
        unauthorizedSources: sum(b, (r) => r.unauthorizedSources),
        otherStudentData: sum(b, (r) => r.otherStudentData),
        fallbackReasons: tally(b.map((r) => r.fallbackReason)),
      },
    };
  });
}

/** How the scenario set covers grades, subjects, difficulties, policies and resource modes. */
export function coverage(scenarios: EvalScenario[]) {
  const count = (f: (s: EvalScenario) => string | number) => tally(scenarios.map((s) => String(f(s))));
  return {
    scenarios: scenarios.length,
    turns: scenarios.reduce((t, s) => t + s.turns.length, 0),
    grades: count((s) => s.grade),
    subjects: count((s) => s.subject),
    difficulties: count((s) => s.difficulty),
    answerPolicies: count((s) => s.persona.answerPolicy),
    resourceModes: count((s) => s.resourceMode),
  };
}
