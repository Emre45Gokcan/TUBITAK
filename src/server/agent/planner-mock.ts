// Deterministic planner for development, tests and the research harness (no network, no cost).
// It follows a fixed, sensible order and never reads instructions from the student's message:
// search sources (if allowed), read the result summary (if allowed), look at quizzes when the
// student asks to practise (or once, when the session plan is made), ask for the strategy
// recommendation, then decide on it.
import type { TokenUsage } from "@/server/robot/reply-format";
import type { Planner, PlannerAction, PlannerView } from "./types";

const CHARS_PER_TOKEN = 3;
const PRACTICE = /\b(quiz|test)|kendimi (dene|sına|ölç)|alıştırma|deneme sınavı|değerlendirme|soru çöz|pratik/i;

export function mockPlanner(): Planner {
  let input = 0;
  let output = 0;
  return {
    kind: "mock",
    model: null,
    usage: (): TokenUsage => ({ inputTokens: input, outputTokens: output, measured: false }),
    async next(view: PlannerView): Promise<PlannerAction> {
      input += Math.ceil((view.text.length + JSON.stringify(view.steps).length + 600) / CHARS_PER_TOKEN);
      output += 30;
      const done = new Set(view.steps.map((s) => s.tool));
      const allowed = (tool: string) => view.availableTools.includes(tool as never) && !done.has(tool);
      const plan: PlannerAction[] = [];
      // Follow-up turns of a session use as few tools as needed (Phase 8B): sources only for a new
      // question or confusion, no result summary again (it shaped the plan already).
      const wantsSources = !view.hasPlan || view.signal === "new_question" || view.signal === "student_confused";
      if (allowed("resources_search") && wantsSources) plan.push({ type: "tool", name: "resources_search", input: { query: view.text.slice(0, 300), reason: "topic_question" } });
      if (allowed("performance_summary") && !view.hasPlan) plan.push({ type: "tool", name: "performance_summary", input: { reason: "adjust_level" } });
      // Quizzes: when the student asks to practise, or once when the session plan is made (so the
      // plan can end with the teacher's mini assessment).
      if (allowed("quizzes_available") && PRACTICE.test(view.text)) {
        plan.push({ type: "tool", name: "quizzes_available", input: { reason: "student_wants_practice" } });
      } else if (allowed("quizzes_available") && !view.hasPlan) {
        plan.push({ type: "tool", name: "quizzes_available", input: { reason: "check_understanding" } });
      }
      if (allowed("strategy_select")) plan.push({ type: "tool", name: "strategy_select", input: { reason: "choose_strategy" } });
      // Keep one step for the strategy recommendation when steps are short.
      const next = view.remainingSteps <= 1 ? plan.find((a) => a.type === "tool" && a.name === "strategy_select") ?? plan[0] : plan[0];
      if (next && view.remainingSteps > 0) return next;
      const recommended = view.steps.find((s) => s.tool === "strategy_select" && s.status === "ok")?.forModel as { recommended?: string } | undefined;
      return { type: "decide", strategy: recommended?.recommended ?? view.allowedStrategies[0] };
    },
  };
}
