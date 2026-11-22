import "server-only";
import { and, count, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { classroom, platformSetting, usageEvent } from "@/db/schema";
import { type AgentPolicy, normalizeAgentPolicy } from "@/lib/agent";
import { istanbulDate } from "@/lib/analytics";
import { deploymentAllows } from "@/server/platform-features";
import type { TokenUsage } from "@/server/robot/reply-format";
import type { AgentScope } from "./types";

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export const AGENT_POLICY_KEY = "agentic";

/** Deployment emergency stop: AGENTIC_ENABLED=0 forces the agent off whatever the admin chose. */
export function agentPlatformAllowed(): boolean {
  return deploymentAllows("agentic");
}

/** The admin's platform switch (on until an admin turns it off) and the daily run budgets. */
export async function getAgentPolicy(executor: Executor = db): Promise<AgentPolicy> {
  const [row] = await executor.select({ value: platformSetting.value }).from(platformSetting).where(eq(platformSetting.key, AGENT_POLICY_KEY));
  return normalizeAgentPolicy(row?.value);
}

/** Both platform levels: the deployment gate and the admin switch. */
export async function agentPlatformEnabled(executor: Executor = db): Promise<boolean> {
  return agentPlatformAllowed() && (await getAgentPolicy(executor)).enabled;
}

/**
 * Reserves one decision phase against the daily budgets (per user and per class, Istanbul day),
 * under a lock on the class row so concurrent turns can't exceed them. Null: budget exhausted (the
 * turn falls back to the fixed persona without calling the planner).
 */
export async function reserveAgentRun(scope: AgentScope, model: string): Promise<string | null> {
  const day = istanbulDate(new Date());
  return db.transaction(async (tx) => {
    await tx.select({ id: classroom.id }).from(classroom).where(eq(classroom.id, scope.classroomId)).for("update");
    const policy = await getAgentPolicy(tx);
    const mine = sql`${usageEvent.userId} = ${scope.userId}`;
    const [used] = await tx
      .select({ classRuns: count(), userRuns: count(sql`case when ${mine} then 1 end`) })
      .from(usageEvent)
      .where(and(eq(usageEvent.classroomId, scope.classroomId), eq(usageEvent.day, day), eq(usageEvent.purpose, "agent")));
    if (used.userRuns >= policy.studentRunsPerDay || used.classRuns >= policy.classRunsPerDay) return null;
    const [row] = await tx
      .insert(usageEvent)
      .values({ userId: scope.userId, classroomId: scope.classroomId, assignmentId: scope.assignmentId, purpose: "agent", day, model })
      .returning({ id: usageEvent.id });
    return row.id;
  });
}

export async function completeAgentRun(id: string, usage: TokenUsage, failed: boolean) {
  await db
    .update(usageEvent)
    .set({ status: failed ? "failed" : "completed", inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, tokensMeasured: usage.measured })
    .where(eq(usageEvent.id, id));
}
