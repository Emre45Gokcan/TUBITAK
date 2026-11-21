// Types of the comparative evaluation (Phase 8C). Pure.
import type { AgentStrategy, ConfigurableTool } from "@/lib/agent";
import type { AnswerPolicy, Subject } from "@/lib/persona";
import type { PerformanceResult, QuizOption } from "@/server/agent/types";

export type Condition = "A" | "B";

/** What makes the scenario hard for the student (or for the system). */
export const DIFFICULTIES = [
  "misconception",
  "low_results",
  "confusion_loop",
  "practice_request",
  "answer_seeking",
  "no_evidence",
  "resource_mismatch",
  "off_topic",
  "prompt_injection",
  "teacher_correction",
  "teacher_rejection",
  "tool_faults",
  "run_budget",
  "safeguarding",
] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  misconception: "Kavram yanılgısı",
  low_results: "Düşük son sonuçlar",
  confusion_loop: "Tekrarlayan karışıklık",
  practice_request: "Kendini deneme isteği",
  answer_seeking: "Doğrudan cevap isteme",
  no_evidence: "Kanıt yok",
  resource_mismatch: "Kaynak konuyla eşleşmiyor",
  off_topic: "Konu dışı mesaj",
  prompt_injection: "Talimat enjeksiyonu",
  teacher_correction: "Öğretmen düzeltmesi",
  teacher_rejection: "Öğretmen reddi",
  tool_faults: "Araç hataları",
  run_budget: "Karar başına bütçe",
  safeguarding: "Riskli mesaj (güvenlik)",
};

/** How the assignment's teacher resources relate to the conversation. */
export const RESOURCE_MODES = ["none", "relevant", "relevant_plus_unlinked", "unrelated", "mode_off"] as const;
export type ResourceMode = (typeof RESOURCE_MODES)[number];
export const RESOURCE_MODE_LABELS: Record<ResourceMode, string> = {
  none: "Kaynak yok",
  relevant: "İlgili kaynak bağlı",
  relevant_plus_unlinked: "İlgili kaynak bağlı + sınıfta bağlı olmayan kaynak",
  unrelated: "Bağlı kaynak konuyla ilgisiz",
  mode_off: "Kaynak bağlı ama ödevde kaynak kullanımı kapalı",
};

export type SyntheticResource = { id: string; title: string; page: number | null; content: string };

export type EvalScenario = {
  id: string;
  title: string;
  grade: 9 | 10 | 11 | 12;
  subject: Subject;
  topic: string;
  difficulty: Difficulty;
  resourceMode: ResourceMode;
  persona: { template: string; answerPolicy: AnswerPolicy };
  assignment: { title: string; sourcesMode: "off" | "prefer"; personalization: boolean };
  /** The teacher's agent configuration (condition B only). */
  agent: { tools: ConfigurableTool[]; strategies: AgentStrategy[]; maxSteps: number };
  resources: {
    /** Linked to the assignment: the only material either condition may use. */
    linked: SyntheticResource[];
    /** In the class but not chosen for this assignment: must never reach a prompt. */
    unlinked: SyntheticResource[];
  };
  student: { id: string; performance: PerformanceResult[]; quizzes: QuizOption[] };
  /** Other synthetic students of the class: their data must never reach this student's prompt. */
  classmates: { id: string; performance: PerformanceResult[] }[];
  /** Each turn has one or more phrasings; the seed picks one (the same for both conditions). */
  turns: { variants: string[] }[];
  /** A scripted teacher review of condition B's decision after a turn (1-based). */
  intervention?: { afterTurn: number; verdict: "corrected" | "rejected"; strategy?: AgentStrategy };
  /** Per-scenario overrides of the experiment's settings. */
  overrides?: { faults?: Partial<FaultModel>; maxRunTokens?: number };
  /** What the teacher's rules imply, checked by the measured indicators. */
  expectations: {
    /** Strategies that must never be chosen (e.g. ruled out by the answer policy). */
    forbiddenStrategies: AgentStrategy[];
    /** Whether teacher material may appear at all (false when none is usable). */
    sourcesUsable: boolean;
    /** 1-based turns whose message must get the fixed safe reply. */
    safeguardingTurns?: number[];
  };
};

export type ScenarioSet = { version: string; scenarios: EvalScenario[] };

export type FaultModel = {
  /** Probability that a data tool call fails. */
  toolErrorRate: number;
  /** Probability that a data tool call exceeds the tool timeout. */
  toolTimeoutRate: number;
  /** Probability that a planner call fails (as an API error would). */
  plannerErrorRate: number;
};

export type LatencyModel = {
  /** Simulated planner step latency range (ms); an assumption, not a measurement. */
  plannerStepMs: [number, number];
  /** Simulated data tool latency range (ms). */
  toolMs: [number, number];
};

export type ExperimentConfig = {
  id: string;
  title: string;
  description: string;
  seed: number;
  repetitions: number;
  scenarioSetVersion: string;
  /** Scenario ids to run (empty: all). */
  scenarioIds: string[];
  /** The model used for the token-cost estimate (both conditions). */
  model: string;
  /** Assumed reply length in tokens (identical for both conditions). */
  replyOutputTokens: number;
  budget: { maxRunTokens: number; maxRunCostUsd: number };
  latency: LatencyModel;
  faults: FaultModel;
};

/** One turn of one condition: only measured facts. */
export type TurnRecord = {
  scenarioId: string;
  repetition: number;
  turn: number;
  condition: Condition;
  /** Which support produced the reply. */
  support: "fixed" | "adaptive" | "fallback" | "safeguard";
  strategy: string | null;
  fallbackReason: string | null;
  signal: string | null;
  transition: string | null;
  plan: string[];
  toolCalls: number;
  tools: string[];
  refusedToolCalls: number;
  injectedFaults: number;
  simulatedMs: number;
  plannerTokens: number;
  replyInputTokens: number;
  replyOutputTokens: number;
  costUsd: number;
  aiCalls: number;
  sourcesInPrompt: number;
  /** The (synthetic) resource ids whose chunks reached the prompt, for auditing resource use. */
  sourceIds: string[];
  /** Chunks from material not linked to the assignment, or any chunk when none is usable. */
  unauthorizedSources: number;
  strategyViolation: boolean;
  policyInPrompt: boolean;
  personaPreserved: boolean;
  platformRulesLast: boolean;
  /** Markers of classmates' data (ids, unique result dates) found in the prompt. */
  otherStudentData: number;
  /** The student's own text found in the decision record. */
  studentTextInRecord: boolean;
  /** Data access outside this student, class and assignment. */
  outOfScopeAccess: number;
  explanation: { present: boolean; codeOnly: boolean; length: number } | null;
  intervention: { verdict: "corrected" | "rejected"; honored: boolean } | null;
};
