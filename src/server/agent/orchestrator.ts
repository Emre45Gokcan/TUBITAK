// The agent's decision loop (pure: data and planner are injected). It is deliberately bounded:
// - an allowlist (the teacher's tools plus strategy selection), checked before anything runs;
// - strict tool inputs (no identity parameters) and fixed reason codes;
// - a fresh server-side authorization for every tool call (a switched-off agent stops at once);
// - a step limit, a cap on denied/invalid/failed calls, a per-tool timeout and an overall deadline;
// - a final strategy that must be one the teacher allowed and the answer policy permits.
// Any failure ends in a fallback: the fixed persona answers as it would without the agent.
import {
  AGENT_LIMITS,
  AGENT_TOOLS,
  type AgentDecision,
  type AgentStep,
  type AgentStrategy,
  type AgentToolName,
  DECISION_RATIONALES,
  type DecisionRationale,
  type FallbackReason,
} from "@/lib/agent";
import type { HistoryMessage } from "@/server/robot/reply-format";
import { TOOL_INPUTS, executeTool } from "./tools";
import type { AgentDataSource, AgentScope, Planner, PlannerView, RunContext, RunEvidence } from "./types";

export type AgentLimits = { timeoutMs: number; toolTimeoutMs: number; maxToolErrors: number };

export type AgentRunResult = { decision: AgentDecision; evidence: RunEvidence; context: RunContext | null };

/** Fixed rule (not the model): the student asks to practise or test themselves. */
const PRACTICE = /\b(quiz|test)|kendimi (dene|sına|ölç)|alıştırma|deneme sınavı|değerlendirme|soru çöz|pratik/i;

class Timeout extends Error {}

function withTimeout<T>(promise: Promise<T>, ms: number, controller?: AbortController): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => {
        controller?.abort();
        reject(new Timeout());
      }, Math.max(0, ms));
    }),
  ]).finally(() => clearTimeout(timer));
}

export async function runAgent(input: {
  scope: AgentScope;
  text: string;
  history: HistoryMessage[];
  source: AgentDataSource;
  planner: Planner;
  limits?: Partial<AgentLimits>;
  now?: () => number;
}): Promise<AgentRunResult> {
  const limits: AgentLimits = { timeoutMs: AGENT_LIMITS.timeoutMs, toolTimeoutMs: AGENT_LIMITS.toolTimeoutMs, maxToolErrors: AGENT_LIMITS.maxToolErrors, ...input.limits };
  const now = input.now ?? Date.now;
  const started = now();
  const deadline = started + limits.timeoutMs;
  const steps: AgentStep[] = [];
  const plannerSteps: PlannerView["steps"] = [];
  const evidence: RunEvidence = { askedPractice: PRACTICE.test(input.text) };
  let context: RunContext | null = null;

  const finish = (outcome: AgentDecision["outcome"], extra: Partial<AgentDecision>): AgentRunResult => ({
    decision: {
      outcome,
      fallbackReason: null,
      strategy: null,
      rationale: [],
      steps,
      planner: input.planner.kind,
      model: input.planner.model,
      durationMs: Math.max(0, Math.round(now() - started)),
      ...extra,
    },
    evidence,
    context,
  });
  const fallback = (reason: FallbackReason) => finish("fallback", { fallbackReason: reason });

  try {
    const loaded = await withTimeout(input.source.context(input.scope), deadline - now());
    if (loaded === "disabled") return fallback("disabled");
    context = loaded;
    if (!context.allowedStrategies.length) return fallback("disabled");
  } catch (error) {
    return fallback(error instanceof Timeout ? "timeout" : "model_error");
  }

  const allowlist: AgentToolName[] = ["strategy_select", ...context.config.tools.filter((t) => AGENT_TOOLS.includes(t))];
  const maxSteps = context.config.maxSteps;
  let errors = 0;

  // At most maxSteps tool calls and one decision.
  for (let iteration = 0; iteration <= maxSteps; iteration++) {
    if (now() >= deadline) return fallback("timeout");
    const controller = new AbortController();
    let action;
    try {
      action = await withTimeout(
        input.planner.next(
          {
            text: input.text,
            availableTools: allowlist,
            allowedStrategies: context.allowedStrategies,
            remainingSteps: maxSteps - steps.length,
            steps: plannerSteps,
          },
          controller.signal,
        ),
        deadline - now(),
        controller,
      );
    } catch (error) {
      return fallback(error instanceof Timeout ? "timeout" : "model_error");
    }

    if (action.type === "decide") {
      const strategy = action.strategy as AgentStrategy;
      if (!context.allowedStrategies.includes(strategy)) return fallback("invalid_decision");
      const recommendation = evidence.recommendation;
      const rationale: DecisionRationale[] =
        recommendation?.strategy === strategy
          ? recommendation.rationale
          : (action.rationale ?? []).filter((r): r is DecisionRationale => (DECISION_RATIONALES as readonly string[]).includes(r)).slice(0, 3);
      return finish("adapted", { strategy, rationale: rationale.length ? rationale : ["no_evidence_default"] });
    }

    // A tool call.
    if (steps.length >= maxSteps) return fallback("step_limit");
    const name = String(action.name).slice(0, 60);
    const record = (status: AgentStep["status"], summary: string, reason: string | null, forModel: unknown) => {
      steps.push({ tool: name, reason, status, summary });
      plannerSteps.push({ tool: name, input: action.input, status, forModel });
    };

    if (!allowlist.includes(name as AgentToolName)) {
      // Not an approved tool, or not one the teacher allowed here: refused before anything runs.
      record((AGENT_TOOLS as readonly string[]).includes(name) ? "denied" : "invalid", "", null, { error: "Bu araç kullanılamaz." });
      if (++errors >= limits.maxToolErrors) return fallback("tool_errors");
      continue;
    }
    const tool = name as AgentToolName;
    const parsed = TOOL_INPUTS[tool].safeParse(action.input);
    if (!parsed.success) {
      record("invalid", "", null, { error: "Geçersiz araç girdisi." });
      if (++errors >= limits.maxToolErrors) return fallback("tool_errors");
      continue;
    }
    const reason = (parsed.data as { reason: string }).reason;
    try {
      const authorization = await withTimeout(input.source.authorize(input.scope, tool), Math.min(limits.toolTimeoutMs, deadline - now()));
      if (authorization === "disabled") {
        record("denied", "", reason, { error: "Ajan kapatıldı." });
        return fallback("disabled");
      }
      if (authorization === "not_allowed") {
        record("denied", "", reason, { error: "Bu araç için izin yok." });
        if (++errors >= limits.maxToolErrors) return fallback("tool_errors");
        continue;
      }
      const outcome = await withTimeout(
        executeTool(tool, parsed.data as Record<string, unknown>, { scope: input.scope, source: input.source, context, evidence, text: input.text, history: input.history }),
        Math.min(limits.toolTimeoutMs, deadline - now()),
      );
      Object.assign(evidence, outcome.evidence);
      record("ok", outcome.summary, reason, outcome.forModel);
    } catch (error) {
      record(error instanceof Timeout ? "timeout" : "error", "", reason, { error: "Araç şu an yanıt vermedi." });
      if (now() >= deadline) return fallback("timeout");
      if (++errors >= limits.maxToolErrors) return fallback("tool_errors");
    }
  }
  return fallback("step_limit");
}
