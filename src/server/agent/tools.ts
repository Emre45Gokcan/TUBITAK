// The approved, read-only agent tools (pure: data access goes through AgentDataSource).
// Input schemas are strict: no extra keys (so no "studentId", "classroomId" or the like) and a
// fixed reason code. Identity and scope always come from the server-side AgentScope.
import { z } from "zod";
import {
  AGENT_STRATEGY_LABELS,
  type AgentToolName,
  type DecisionRationale,
  PLAN_TRANSITION_LABELS,
  type PlanSignal,
  type SessionPlan,
  TOOL_REASONS,
} from "@/lib/agent";
import { sourceLocation } from "@/lib/resources";
import type { HistoryMessage } from "@/server/robot/reply-format";
import { adaptPlan, createPlan, currentStrategy } from "./plan";
import { recommendStrategy } from "./recommend";
import type { AgentDataSource, AgentScope, PerformanceResult, QuizOption, RunContext, RunEvidence } from "./types";

export { recommendStrategy } from "./recommend";

export const TOOL_INPUTS = {
  resources_search: z
    .object({
      query: z.string().max(300).describe("Öğretmen kaynaklarında aranacak kısa ifade (konunun anahtar kelimeleri)."),
      reason: z.enum(TOOL_REASONS.resources_search),
    })
    .strict(),
  performance_summary: z.object({ reason: z.enum(TOOL_REASONS.performance_summary) }).strict(),
  quizzes_available: z.object({ reason: z.enum(TOOL_REASONS.quizzes_available) }).strict(),
  strategy_select: z.object({ reason: z.enum(TOOL_REASONS.strategy_select) }).strict(),
} satisfies Record<AgentToolName, z.ZodObject>;

export const TOOL_MODEL_DESCRIPTIONS: Record<AgentToolName, string> = {
  resources_search:
    "Öğretmenin bu ödev için seçtiği ders kaynaklarında arar. Yalnızca bu ödeve bağlı kaynaklar aranır; sonuç olarak parça başlıkları ve sayfaları döner.",
  performance_summary:
    "Bu öğrencinin, bu ödevin dersi ve konusundaki son sonuçlarını yalnızca aralık olarak (ör. %40-59) döndürür. Başka öğrencilerin verisine erişilemez.",
  quizzes_available: "Sınıfın yayımlanmış mini değerlendirmelerini ve öğrencinin kalan deneme hakkını listeler. Hiçbir şey göndermez.",
  strategy_select: "Öğretmenin izin verdiği stratejileri ve toplanan kanıta göre kurala dayalı öneriyi döndürür.",
};

export type ToolOutcome = { summary: string; forModel: unknown; evidence: Partial<RunEvidence> };

const quote = (text: string, max = 60) => `“${text.replace(/\s+/g, " ").trim().slice(0, max)}”`;

function summarizePerformance(results: PerformanceResult[]): string {
  if (!results.length) return "bu konuda kayıtlı sonuç yok";
  const latest = results[0];
  return `bu konuda ${results.length} sonuç; en yenisi ${latest.date} tarihli ${latest.source === "official" ? "ölçme" : "mini değerlendirme"}, aralık ${latest.range}`;
}

function summarizeQuizzes(quizzes: QuizOption[]): string {
  if (!quizzes.length) return "uygun mini değerlendirme yok";
  return quizzes
    .slice(0, 3)
    .map((q) => `${quote(q.title, 50)}${q.attemptsLeft === null ? "" : ` (${q.attemptsLeft} deneme hakkı)`}`)
    .join(", ");
}

/**
 * Runs one tool after the data source authorized it. Results for the model are minimal (titles,
 * pages, ranges, counts); the summary is what the teacher reads.
 */
export async function executeTool(
  tool: AgentToolName,
  input: Record<string, unknown>,
  ctx: {
    scope: AgentScope;
    source: AgentDataSource;
    context: RunContext;
    evidence: RunEvidence;
    text: string;
    history: HistoryMessage[];
    plan: SessionPlan | null;
    signal: PlanSignal;
  },
): Promise<ToolOutcome> {
  switch (tool) {
    case "resources_search": {
      const query = String(input.query ?? "").trim() || ctx.text;
      const sources = await ctx.source.searchResources(ctx.scope, query, ctx.history);
      const summary = sources.length
        ? `${sources.length} parça bulundu (${[...new Set(sources.map((s) => `${quote(s.title, 50)}${sourceLocation(s) ? ` ${sourceLocation(s)}` : ""}`))].slice(0, 3).join(", ")})`
        : "eşleşen parça bulunamadı";
      return {
        summary,
        forModel: { found: sources.length, sources: sources.map((s) => ({ id: s.id, title: s.title, page: s.page, heading: s.heading })) },
        evidence: { sources },
      };
    }
    case "performance_summary": {
      const performance = await ctx.source.performanceSummary(ctx.scope);
      return {
        summary: summarizePerformance(performance),
        forModel: { results: performance.map((r) => ({ source: r.source, date: r.date, range: r.range })) },
        evidence: { performance },
      };
    }
    case "quizzes_available": {
      const quizzes = await ctx.source.availableQuizzes(ctx.scope);
      return { summary: summarizeQuizzes(quizzes), forModel: { quizzes }, evidence: { quizzes } };
    }
    case "strategy_select": {
      // Phase 8B: the recommendation is the current step of the session plan (created on the
      // first adapted message, then moved by the rule-based signal of each new message).
      const allowed = ctx.context.allowedStrategies;
      const planUpdate = ctx.plan
        ? adaptPlan(ctx.plan, ctx.signal, allowed, ctx.evidence)
        : { plan: createPlan(allowed, ctx.evidence, ctx.context.personaMethod), transition: "created" as const };
      const base = recommendStrategy(allowed, ctx.evidence, ctx.context.personaMethod);
      const strategy = currentStrategy(planUpdate.plan);
      const rationale: DecisionRationale[] =
        planUpdate.transition === "teacher_corrected" ? ["teacher_correction"] : strategy === base.strategy ? base.rationale : ["session_plan"];
      const recommendation = { strategy, rationale };
      return {
        summary: `öneri: ${AGENT_STRATEGY_LABELS[strategy]} (${PLAN_TRANSITION_LABELS[planUpdate.transition]})`,
        forModel: {
          allowed: allowed.map((s) => ({ id: s, label: AGENT_STRATEGY_LABELS[s] })),
          recommended: strategy,
          rationale: recommendation.rationale,
          plan: planUpdate.plan.steps.map((s) => s.strategy),
          current: planUpdate.plan.current,
        },
        evidence: { recommendation, planUpdate },
      };
    }
  }
}
