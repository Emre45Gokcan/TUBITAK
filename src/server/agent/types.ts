// Shared types of the agent (pure). The orchestrator depends only on these interfaces, so the
// same code runs against the database (production) and against synthetic data (tests, research).
import type { AgentConfig, AgentStrategy, AgentToolName, DecisionRationale, PlanSignal, PlanTransition, SessionPlan } from "@/lib/agent";
import type { AnswerPolicy, TeachingMethod } from "@/lib/persona";
import type { ResultRange } from "@/lib/assessment";
import type { HistoryMessage, TokenUsage } from "@/server/robot/reply-format";
import type { SourceChunk } from "@/server/robot/sources";

/**
 * Who the agent works for, resolved by the server from the session and the database. Tools never
 * take these as arguments: the model can't name another student, class or assignment.
 */
export type AgentScope = {
  purpose: "student" | "preview";
  /** The student (student turns) or the teacher/admin (previews). */
  userId: string;
  userRole: "student" | "teacher" | "admin";
  classroomId: string;
  assignmentId: string;
};

/** "ok", "disabled" (a switch is off now: stop the run) or "not_allowed" (this tool isn't permitted). */
export type Authorization = "ok" | "disabled" | "not_allowed";

export type PerformanceResult = { source: "official" | "mini_assessment"; topic: string; date: string; range: ResultRange };
export type QuizOption = { title: string; topic: string; linkedToAssignment: boolean; attemptsLeft: number | null };

export type RunContext = {
  config: AgentConfig;
  /** The teacher's strategies minus those the assignment's answer policy rules out. */
  allowedStrategies: AgentStrategy[];
  personaMethod: TeachingMethod;
  answerPolicy: AnswerPolicy;
  topic: string;
};

/**
 * Data access for the agent. Every method checks permissions itself (the production version
 * re-reads the switches, enrollment, assignment and teacher ownership from the database on each
 * call) and scopes every query to `scope`; nothing trusts the orchestrator or the model.
 */
export interface AgentDataSource {
  /** The run's configuration, or "disabled" when any switch is off or the assignment isn't configured. */
  context(scope: AgentScope): Promise<RunContext | "disabled">;
  authorize(scope: AgentScope, tool: AgentToolName): Promise<Authorization>;
  searchResources(scope: AgentScope, query: string, history: HistoryMessage[]): Promise<SourceChunk[]>;
  performanceSummary(scope: AgentScope): Promise<PerformanceResult[]>;
  availableQuizzes(scope: AgentScope): Promise<QuizOption[]>;
}

/** What the tools found during a run (used for the reply and the explanation). */
export type RunEvidence = {
  sources?: SourceChunk[];
  performance?: PerformanceResult[];
  quizzes?: QuizOption[];
  recommendation?: { strategy: AgentStrategy; rationale: DecisionRationale[] };
  /** The session plan the strategy tool proposes (Phase 8B). */
  planUpdate?: { plan: SessionPlan; transition: PlanTransition };
  /** From the student's message, by a fixed rule (not the model). */
  askedPractice: boolean;
};

/** What the planner sees: the student's message (untrusted), the allowed tools and earlier results. */
export type PlannerView = {
  text: string;
  /** The session already has a plan (follow-up turn), and the rule-based signal of this message. */
  hasPlan: boolean;
  signal: PlanSignal;
  availableTools: AgentToolName[];
  allowedStrategies: AgentStrategy[];
  remainingSteps: number;
  steps: { tool: string; input: unknown; status: string; forModel: unknown }[];
};

export type PlannerAction = { type: "tool"; name: string; input: unknown } | { type: "decide"; strategy: string; rationale?: string[] };

export interface Planner {
  readonly kind: "mock" | "claude" | "scripted";
  readonly model: string | null;
  next(view: PlannerView, signal: AbortSignal): Promise<PlannerAction>;
  /** Tokens used so far (the provider's numbers, or an estimate). */
  usage(): TokenUsage;
}
