import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { assignment, classroom } from "@/db/schema";
import { type AgentDecision, agentConfigSchema, explainDecision } from "@/lib/agent";
import type { TurnAdaptation } from "@/server/robot/turn";
import type { ResolvedAssignment } from "@/server/assignments/resolve";
import type { CompanionAccess } from "@/server/companion/access";
import type { HistoryMessage } from "@/server/robot/reply-format";
import { aiMockEnabled } from "@/server/robot/mock";
import type { SourceChunk } from "@/server/robot/sources";
import { agentPlatformEnabled, completeAgentRun, reserveAgentRun } from "./config";
import { dbAgentDataSource } from "./data-source";
import { runAgent } from "./orchestrator";
import { claudePlanner } from "./planner-claude";
import { mockPlanner } from "./planner-mock";
import { adaptationPrompt } from "./prompt";
import type { AgentScope } from "./types";

export type AgentTurn = { adapt(text: string, history: HistoryMessage[]): Promise<TurnAdaptation> };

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
    async adapt(text, history) {
      const planner = aiMockEnabled() ? mockPlanner() : claudePlanner(model, assigned.personalization.topic);
      const reservation = await reserveAgentRun(scope, model);
      let decision: AgentDecision;
      let personality: string | null = null;
      let sources: SourceChunk[] | null = null;
      let usedPerformance = false;
      if (!reservation) {
        decision = FALLBACK_DECISION("budget", planner.kind);
      } else {
        const result = await runAgent({ scope, text, history, source: dbAgentDataSource, planner });
        decision = result.decision;
        await completeAgentRun(reservation, planner.usage(), decision.fallbackReason === "model_error" || decision.fallbackReason === "timeout");
        const block = decision.outcome === "adapted" ? adaptationPrompt(decision, result.evidence) : null;
        if (block) {
          personality = `${basePersonality}\n\n${block}`;
          sources = result.evidence.sources ?? null;
          usedPerformance = Boolean(result.evidence.performance?.length);
        }
      }
      return { personality, sources, record: { ...decision, explanation: explainDecision(decision) }, usedPerformance };
    },
  };
}
