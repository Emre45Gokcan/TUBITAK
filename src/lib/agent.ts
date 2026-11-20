// Teacher-supervised agentic assistance (Phase 8A). Client-safe and pure: the approved tools and
// strategies, limits, the teacher's configuration, decision records and their explanations.
//
// The agent only *decides how to help* (which read-only tools to consult, which teaching strategy
// to use); the reply itself is still written by the fixed persona pipeline. It can never write:
// no grades, no publishing, no quiz changes, no profile changes, no submissions.
import { z } from "zod";
import type { AnswerPolicy } from "@/lib/persona";

export const AGENT_TOOLS = ["resources_search", "performance_summary", "quizzes_available", "strategy_select"] as const;
export type AgentToolName = (typeof AGENT_TOOLS)[number];
/** Tools a teacher can switch on per assignment; strategy selection is always part of a run. */
export const CONFIGURABLE_TOOLS = ["resources_search", "performance_summary", "quizzes_available"] as const;
export type ConfigurableTool = (typeof CONFIGURABLE_TOOLS)[number];

export const AGENT_TOOL_LABELS: Record<AgentToolName, string> = {
  resources_search: "Öğretmen kaynaklarında arama",
  performance_summary: "Konuyla ilgili sonuç özeti",
  quizzes_available: "Uygun mini değerlendirmeler",
  strategy_select: "Öğretim stratejisi seçimi",
};

export const AGENT_TOOL_DESCRIPTIONS: Record<AgentToolName, string> = {
  resources_search: "Bu ödevde seçtiğiniz ders kaynaklarından öğrencinin sorusuyla eşleşen parçaları bulur (ödevin kaynak ayarı açık olmalı).",
  performance_summary:
    "Yalnızca bu öğrencinin bu ödevin dersi ve konusundaki ölçme ve mini değerlendirme sonuçlarını, aralık olarak okur (kişiselleştirme izinleri gerekir).",
  quizzes_available: "Sınıfın yayımlanmış mini değerlendirmelerini ve öğrencinin kalan deneme hakkını görür; hiçbir şeyi göndermez.",
  strategy_select: "İzin verdiğiniz stratejiler arasından, toplanan kanıta göre kurala dayalı bir öneri yapar.",
};

export const AGENT_STRATEGIES = ["socratic", "scaffolded_hints", "worked_example", "concept_review", "source_guided", "self_check"] as const;
export type AgentStrategy = (typeof AGENT_STRATEGIES)[number];

export const AGENT_STRATEGY_LABELS: Record<AgentStrategy, string> = {
  socratic: "Sorularla yönlendirme",
  scaffolded_hints: "Adım adım ipucu",
  worked_example: "Benzer çözümlü örnek",
  concept_review: "Önkoşul kavram tekrarı",
  source_guided: "Öğretmen kaynağına dayalı açıklama",
  self_check: "Kendini sınama önerisi",
};

/**
 * Strategies an assignment's answer policy rules out (enforced on the server, whatever the teacher
 * ticked or the model chose): a worked example is never offered when answers must stay hidden.
 */
export function strategyAllowedByPolicy(strategy: AgentStrategy, answerPolicy: AnswerPolicy): boolean {
  return !(strategy === "worked_example" && answerPolicy === "hints_only");
}

/** Why the agent consulted a tool: fixed codes only, never free text (no student content in records). */
export const TOOL_REASONS = {
  resources_search: ["topic_question", "needs_explanation", "check_facts"],
  performance_summary: ["adjust_level", "choose_strategy"],
  quizzes_available: ["student_wants_practice", "check_understanding"],
  strategy_select: ["choose_strategy"],
} as const satisfies Record<AgentToolName, readonly string[]>;

export const REASON_LABELS: Record<string, string> = {
  topic_question: "öğrencinin sorusu ödevin konusuyla ilgili",
  needs_explanation: "açıklama için kaynak gerekiyor",
  check_facts: "bilgiyi öğretmen kaynağıyla doğrulamak için",
  adjust_level: "açıklamanın düzeyini ayarlamak için",
  choose_strategy: "strateji seçimine kanıt toplamak için",
  student_wants_practice: "öğrenci kendini denemek istiyor",
  check_understanding: "anlamayı kontrol etmek için",
};

/** Why a strategy was chosen (codes; rule-based ones come from the strategy tool). */
export const DECISION_RATIONALES = [
  "low_recent_results",
  "sources_available",
  "student_asked_practice",
  "no_evidence_default",
  "persona_method",
] as const;
export type DecisionRationale = (typeof DECISION_RATIONALES)[number];

export const RATIONALE_LABELS: Record<DecisionRationale, string> = {
  low_recent_results: "bu konudaki son sonuçlar %60'ın altında (kural)",
  sources_available: "öğretmen kaynaklarında eşleşen bölüm bulundu",
  student_asked_practice: "öğrenci kendini denemek istedi ve uygun bir mini değerlendirme var",
  no_evidence_default: "belirgin bir kanıt yok; izin verilen varsayılan strateji",
  persona_method: "personanın öğretim yöntemine en yakın strateji",
};

export const AGENT_LIMITS = {
  /** Tool calls per turn (teachers choose 1–4). */
  maxSteps: 4,
  defaultSteps: 3,
  /** Whole decision phase. */
  timeoutMs: 12_000,
  /** One tool call. */
  toolTimeoutMs: 4_000,
  /** Denied, failed or invalid tool calls before the run gives up (fallback). */
  maxToolErrors: 2,
  /** Output tokens per planning step (real model only). */
  plannerMaxTokens: 1024,
} as const;

export const FALLBACK_REASONS = ["disabled", "budget", "timeout", "step_limit", "tool_errors", "invalid_decision", "model_error"] as const;
export type FallbackReason = (typeof FALLBACK_REASONS)[number];
export const FALLBACK_LABELS: Record<FallbackReason, string> = {
  disabled: "ajan bu sırada kapatıldı ya da izinler değişti",
  budget: "günlük ajan bütçesi doldu",
  timeout: "karar süresi doldu",
  step_limit: "adım sınırına karar verilmeden ulaşıldı",
  tool_errors: "izin verilmeyen ya da hatalı araç çağrıları",
  invalid_decision: "izin verilmeyen bir strateji seçildi",
  model_error: "yapay zekâ servisine ulaşılamadı",
};

/** The teacher's explicit configuration of one assignment (null until saved once). */
export const agentConfigSchema = z.object({
  tools: z.array(z.enum(CONFIGURABLE_TOOLS)).max(CONFIGURABLE_TOOLS.length),
  strategies: z.array(z.enum(AGENT_STRATEGIES)).min(1, "En az bir strateji seçin.").max(AGENT_STRATEGIES.length),
  maxSteps: z.number().int().min(1).max(AGENT_LIMITS.maxSteps),
});
export type AgentConfig = z.infer<typeof agentConfigSchema>;

export const DEFAULT_AGENT_CONFIG: AgentConfig = { tools: [], strategies: ["socratic", "scaffolded_hints"], maxSteps: AGENT_LIMITS.defaultSteps };

/** The platform switch and daily run budgets (admin; stored in platform_setting "agentic"). Off by default. */
export type AgentPolicy = { enabled: boolean; studentRunsPerDay: number; classRunsPerDay: number };
export const DEFAULT_AGENT_POLICY: AgentPolicy = { enabled: false, studentRunsPerDay: 40, classRunsPerDay: 400 };
export const AGENT_POLICY_BOUNDS = { studentRunsPerDay: { min: 1, max: 100 }, classRunsPerDay: { min: 1, max: 2000 } } as const;

export function normalizeAgentPolicy(raw: unknown): AgentPolicy {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const bounded = (key: keyof typeof AGENT_POLICY_BOUNDS) => {
    const n = value[key];
    const { min, max } = AGENT_POLICY_BOUNDS[key];
    return typeof n === "number" && Number.isInteger(n) && n >= min && n <= max ? n : DEFAULT_AGENT_POLICY[key];
  };
  return { enabled: value.enabled === true, studentRunsPerDay: bounded("studentRunsPerDay"), classRunsPerDay: bounded("classRunsPerDay") };
}

// --- Decision records ----------------------------------------------------------------------------

export type AgentStepStatus = "ok" | "denied" | "error" | "timeout" | "invalid";

/** One tool call: the tool, the reason code, what happened, and a teacher-readable summary (no student text). */
export type AgentStep = { tool: string; reason: string | null; status: AgentStepStatus; summary: string };

export type AgentDecision = {
  outcome: "adapted" | "fallback";
  fallbackReason: FallbackReason | null;
  strategy: AgentStrategy | null;
  rationale: DecisionRationale[];
  steps: AgentStep[];
  planner: "mock" | "claude" | "scripted";
  model: string | null;
  durationMs: number;
};

/** A decision as stored with its reply, with the explanation teachers read. */
export type AgentRecord = AgentDecision & { explanation: string };

const STATUS_LABELS: Record<AgentStepStatus, string> = {
  ok: "",
  denied: " (reddedildi: izin yok)",
  error: " (hata)",
  timeout: " (zaman aşımı)",
  invalid: " (geçersiz araç çağrısı)",
};

/** The teacher-readable explanation of a decision, built only from codes and server summaries. */
export function explainDecision(decision: Pick<AgentDecision, "outcome" | "fallbackReason" | "strategy" | "rationale" | "steps">): string {
  const steps = decision.steps.map((s) => {
    const label = AGENT_TOOL_LABELS[s.tool as AgentToolName] ?? `bilinmeyen araç “${s.tool.slice(0, 40)}”`;
    const reason = s.reason && REASON_LABELS[s.reason] ? ` — ${REASON_LABELS[s.reason]}` : "";
    return `${label}${STATUS_LABELS[s.status]}${reason}${s.summary ? `: ${s.summary}` : ""}`;
  });
  const used = steps.length ? `Kullanılan araçlar: ${steps.join("; ")}.` : "Hiç araç kullanılmadı.";
  if (decision.outcome === "fallback") {
    const why = decision.fallbackReason ? FALLBACK_LABELS[decision.fallbackReason] : "bilinmeyen neden";
    return `Uyarlama yapılmadı (${why}); sabit persona her zamanki ayarlarıyla yanıt verdi. ${used}`;
  }
  const strategy = decision.strategy ? AGENT_STRATEGY_LABELS[decision.strategy] : "?";
  const why = decision.rationale.map((r) => RATIONALE_LABELS[r]).filter(Boolean);
  return `Seçilen strateji: ${strategy}${why.length ? ` (gerekçe: ${why.join("; ")})` : ""}. ${used}`;
}
