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

export const AGENT_STRATEGIES = ["socratic", "scaffolded_hints", "worked_example", "concept_review", "explanation", "source_guided", "self_check"] as const;
export type AgentStrategy = (typeof AGENT_STRATEGIES)[number];

export const AGENT_STRATEGY_LABELS: Record<AgentStrategy, string> = {
  socratic: "Sorularla yönlendirme",
  scaffolded_hints: "Adım adım ipucu",
  worked_example: "Benzer çözümlü örnek",
  concept_review: "Önkoşul kavram tekrarı",
  explanation: "Kısa kavram açıklaması",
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
  "session_plan",
  "teacher_correction",
] as const;
export type DecisionRationale = (typeof DECISION_RATIONALES)[number];

export const RATIONALE_LABELS: Record<DecisionRationale, string> = {
  low_recent_results: "bu konudaki son sonuçlar %60'ın altında (kural)",
  sources_available: "öğretmen kaynaklarında eşleşen bölüm bulundu",
  student_asked_practice: "öğrenci kendini denemek istedi ve uygun bir mini değerlendirme var",
  no_evidence_default: "belirgin bir kanıt yok; izin verilen varsayılan strateji",
  persona_method: "personanın öğretim yöntemine en yakın strateji",
  session_plan: "oturum planının sıradaki adımı",
  teacher_correction: "öğretmenin bu oturum için yaptığı düzeltme",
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

export const FALLBACK_REASONS = [
  "disabled",
  "budget",
  "run_budget",
  "timeout",
  "step_limit",
  "tool_errors",
  "invalid_decision",
  "model_error",
  "teacher_paused",
] as const;
export type FallbackReason = (typeof FALLBACK_REASONS)[number];
export const FALLBACK_LABELS: Record<FallbackReason, string> = {
  disabled: "ajan bu sırada kapatıldı ya da izinler değişti",
  budget: "günlük ajan bütçesi doldu",
  run_budget: "bu karar için jeton ya da maliyet sınırı aşıldı",
  teacher_paused: "öğretmen bu oturumdaki ajan kararını reddetti; oturum sabit personayla sürüyor",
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

/**
 * The platform switch, daily run budgets and per-run caps (admin; stored in platform_setting
 * "agentic"). The switch is on until an admin turns it off. Per-run caps stop a decision whose planning would use more tokens
 * or (estimated) cost than allowed; the turn then falls back to the fixed persona.
 */
export type AgentPolicy = {
  enabled: boolean;
  studentRunsPerDay: number;
  classRunsPerDay: number;
  maxRunTokens: number;
  maxRunCostUsd: number;
};
export const DEFAULT_AGENT_POLICY: AgentPolicy = { enabled: true, studentRunsPerDay: 40, classRunsPerDay: 400, maxRunTokens: 8000, maxRunCostUsd: 0.02 };
export const AGENT_POLICY_BOUNDS = {
  studentRunsPerDay: { min: 1, max: 100 },
  classRunsPerDay: { min: 1, max: 2000 },
  maxRunTokens: { min: 500, max: 50_000 },
  maxRunCostUsd: { min: 0.001, max: 1 },
} as const;

export function normalizeAgentPolicy(raw: unknown): AgentPolicy {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const bounded = (key: keyof typeof AGENT_POLICY_BOUNDS, integer: boolean) => {
    const n = value[key];
    const { min, max } = AGENT_POLICY_BOUNDS[key];
    return typeof n === "number" && Number.isFinite(n) && (!integer || Number.isInteger(n)) && n >= min && n <= max ? n : DEFAULT_AGENT_POLICY[key];
  };
  return {
    enabled: value.enabled !== false,
    studentRunsPerDay: bounded("studentRunsPerDay", true),
    classRunsPerDay: bounded("classRunsPerDay", true),
    maxRunTokens: bounded("maxRunTokens", true),
    maxRunCostUsd: bounded("maxRunCostUsd", false),
  };
}

// --- Session plans (Phase 8B) ----------------------------------------------------------------------

/**
 * A short support plan for one learning session: a sequence of teacher-allowed strategies and where
 * the session is in it. It lives only as long as the session (deleted with it) and holds no scores,
 * levels or labels: only strategy codes and step states.
 */
export type PlanStep = { strategy: AgentStrategy; status: "pending" | "active" | "done" | "skipped"; setBy: "agent" | "teacher" };
export type SessionPlan = {
  steps: PlanStep[];
  current: number;
  status: "active" | "paused" | "completed";
  adaptations: number;
  /** A teacher correction not yet applied to a turn: the next turn uses it whatever the signal. */
  corrected?: boolean;
};

/** Up to five kinds of support (e.g. review → explanation → hints → worked example → mini assessment). */
export const PLAN_LIMITS = { maxSteps: 5, maxAdaptations: 12 } as const;

/** What the student's latest message suggests, by fixed rules (never a judgement of mastery). */
export const PLAN_SIGNALS = ["plan_start", "student_confused", "student_attempted", "asked_practice", "new_question", "neutral"] as const;
export type PlanSignal = (typeof PLAN_SIGNALS)[number];
export const PLAN_SIGNAL_LABELS: Record<PlanSignal, string> = {
  plan_start: "oturumun ilk uyarlanmış mesajı",
  student_confused: "öğrenci anlamadığını belirtti",
  student_attempted: "öğrenci bir çözüm denemesi paylaştı (bu bir ustalık kanıtı sayılmaz)",
  asked_practice: "öğrenci kendini denemek istedi",
  new_question: "öğrenci yeni bir soru sordu",
  neutral: "belirgin bir işaret yok",
};

export const PLAN_TRANSITIONS = ["created", "advanced", "stepped_back", "jumped_to_practice", "stayed", "teacher_corrected", "completed"] as const;
export type PlanTransition = (typeof PLAN_TRANSITIONS)[number];
export const PLAN_TRANSITION_LABELS: Record<PlanTransition, string> = {
  created: "plan oluşturuldu",
  advanced: "plan bir adım ilerledi",
  stepped_back: "plan bir önceki desteğe döndü",
  jumped_to_practice: "kendini sınama adımına geçildi",
  stayed: "aynı adımda kalındı",
  teacher_corrected: "öğretmenin düzeltmesi uygulandı",
  completed: "plan tamamlandı; son adımla devam ediliyor",
};

// --- Teacher review (Phase 8B) ---------------------------------------------------------------------

export const REVIEW_VERDICTS = ["approved", "rejected", "corrected"] as const;
export type ReviewVerdict = (typeof REVIEW_VERDICTS)[number];
export const REVIEW_VERDICT_LABELS: Record<ReviewVerdict, string> = {
  approved: "Onaylandı",
  rejected: "Reddedildi (bu oturumda ajan durdu)",
  corrected: "Düzeltildi",
};

/**
 * The teacher-readable record of a review. A review affects only that session (and is undone with
 * it); it never changes the teacher's settings, global rules or any model.
 */
export function explainReview(review: { verdict: ReviewVerdict; correctedStrategy: string | null }): string {
  switch (review.verdict) {
    case "approved":
      return "Öğretmen bu kararı onayladı. Hiçbir ayar değişmedi.";
    case "rejected":
      return "Öğretmen bu kararı reddetti: bu oturumda ajan durduruldu ve sabit persona yanıt veriyor. Genel kurallar ve diğer oturumlar değişmedi.";
    case "corrected": {
      const label = AGENT_STRATEGY_LABELS[review.correctedStrategy as AgentStrategy] ?? "?";
      return `Öğretmen bu kararı düzeltti: bu oturumda sıradaki destek “${label}” olarak ayarlandı. Yalnızca bu oturum etkilenir; genel kurallar değişmez ve hiçbir model yeniden eğitilmez.`;
    }
  }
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
  /** The session plan after this decision (Phase 8B); null for fallbacks and previews without a plan. */
  plan?: { steps: AgentStrategy[]; current: number; transition: PlanTransition; signal: PlanSignal } | null;
  /** Planning tokens and estimated cost of this run (for the per-run caps). */
  usage?: { tokens: number; costUsd: number } | null;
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

function explainPlan(plan: NonNullable<AgentDecision["plan"]>): string {
  const sequence = plan.steps.map((s, i) => `${i + 1}) ${AGENT_STRATEGY_LABELS[s]}`).join(" → ");
  return ` Oturum planı: ${sequence}; şu an ${plan.current + 1}. adım (${PLAN_TRANSITION_LABELS[plan.transition]}; ${PLAN_SIGNAL_LABELS[plan.signal]}).`;
}

/** The teacher-readable explanation of a decision, built only from codes and server summaries. */
export function explainDecision(decision: Pick<AgentDecision, "outcome" | "fallbackReason" | "strategy" | "rationale" | "steps" | "plan">): string {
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
  return `Seçilen strateji: ${strategy}${why.length ? ` (gerekçe: ${why.join("; ")})` : ""}.${decision.plan ? explainPlan(decision.plan) : ""} ${used}`;
}
