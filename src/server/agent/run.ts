import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { agentPlan, assignment, classroom } from "@/db/schema";
import { type AgentDecision, type SessionPlan, agentConfigSchema, explainDecision } from "@/lib/agent";
import type { TurnAdaptation } from "@/server/robot/turn";
import type { ResolvedAssignment } from "@/server/assignments/resolve";
import type { CompanionAccess } from "@/server/companion/access";
import type { HistoryMessage } from "@/server/robot/reply-format";
import { aiMockEnabled } from "@/server/robot/mock";
import type { SourceChunk } from "@/server/robot/sources";
import { agentPlatformEnabled, completeAgentRun, getAgentPolicy, reserveAgentRun } from "./config";
import { dbAgentDataSource } from "./data-source";
import { runAgent } from "./orchestrator";
import { claudePlanner } from "./planner-claude";
import { mockPlanner } from "./planner-mock";
import { isSessionPlan } from "./plan";
import { adaptationPrompt } from "./prompt";
import type { AgentScope } from "./types";

export type AgentTurn = { adapt(text: string, history: HistoryMessage[], sessionId: string | null): Promise<TurnAdaptation> };

/**
 * Real Claude planning stays off until it is explicitly enabled (AGENT_CLAUDE_PLANNER=1, unset in
 * every environment). The rule-based planner is used otherwise, whatever the reply model is.
 */
export function claudePlannerEnabled(): boolean {
  return process.env.AGENT_CLAUDE_PLANNER === "1" && !aiMockEnabled();
}

const FALLBACK_DECISION = (reason: AgentDecision["fallbackReason"], planner: AgentDecision["planner"]): AgentDecision => ({
  outcome: "fallback",
  fallbackReason: reason,
  strategy: null,
  rationale: [],
  steps: [],
  planner,
  model: null,
  durationMs: 0,
});

/**
 * The agent for one assignment turn, or null when it doesn't apply: platform switch, class switch,
 * assignment switch and the teacher's configuration must all be in place. Null means the normal
 * fixed-persona turn with no decision record; a teacher switching the agent off gets this at once.
 */
export async function prepareAgentTurn(access: CompanionAccess, assigned: ResolvedAssignment): Promise<AgentTurn | null> {
  if (!(await agentPlatformEnabled())) return null;
  const [row] = await db
    .select({ agentEnabled: assignment.agentEnabled, agentConfig: assignment.agentConfig, classroomAgentEnabled: classroom.agentEnabled })
    .from(assignment)
    .innerJoin(classroom, eq(classroom.id, assignment.classroomId))
    .where(and(eq(assignment.id, assigned.id), eq(classroom.id, assigned.classroomId)));
  if (!row?.agentEnabled || !row.classroomAgentEnabled || !agentConfigSchema.safeParse(row.agentConfig).success) return null;

  const scope: AgentScope = {
    purpose: access.purpose,
    userId: access.user.id,
    userRole: access.user.role === "admin" ? "admin" : access.user.role === "teacher" ? "teacher" : "student",
    classroomId: assigned.classroomId,
    assignmentId: assigned.id,
  };
  const model = assigned.turnConfig.model;
  const basePersonality = assigned.turnConfig.personality;

  return {
    async adapt(text, history, sessionId) {
      const planner = claudePlannerEnabled() ? claudePlanner(model, assigned.personalization.topic) : mockPlanner();
      // The session's plan (students only), scoped to this student, class and assignment.
      let existing: SessionPlan | null = null;
      if (scope.purpose === "student" && sessionId) {
        const [row] = await db
          .select({ plan: agentPlan.plan })
          .from(agentPlan)
          .where(and(eq(agentPlan.sessionId, sessionId), eq(agentPlan.studentId, scope.userId), eq(agentPlan.assignmentId, scope.assignmentId)));
        existing = row && isSessionPlan(row.plan) ? row.plan : null;
      }
      let decision: AgentDecision;
      let personality: string | null = null;
      let sources: SourceChunk[] | null = null;
      let usedPerformance = false;
      let plan: SessionPlan | null = null;
      if (existing?.status === "paused") {
        // The teacher rejected a decision in this session: the fixed persona answers from now on.
        decision = FALLBACK_DECISION("teacher_paused", planner.kind);
      } else {
        const reservation = await reserveAgentRun(scope, model);
        if (!reservation) {
          decision = FALLBACK_DECISION("budget", planner.kind);
        } else {
          const policy = await getAgentPolicy();
          const result = await runAgent({
            scope,
            text,
            history,
            source: dbAgentDataSource,
            planner,
            plan: existing,
            budget: { maxTokens: policy.maxRunTokens, maxCostUsd: policy.maxRunCostUsd, model },
          });
          decision = result.decision;
          await completeAgentRun(reservation, planner.usage(), decision.fallbackReason === "model_error" || decision.fallbackReason === "timeout");
          const block = decision.outcome === "adapted" ? adaptationPrompt(decision, result.evidence, result.plan) : null;
          if (block) {
            personality = `${basePersonality}\n\n${block}`;
            sources = result.evidence.sources ?? null;
            usedPerformance = Boolean(result.evidence.performance?.length);
            plan = scope.purpose === "student" ? result.plan : null;
          }
        }
      }
      return { personality, sources, record: { ...decision, explanation: explainDecision(decision) }, usedPerformance, plan, planBase: existing };
    },
  };
}
