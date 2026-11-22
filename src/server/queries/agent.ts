import "server-only";
import { and, count, desc, eq, gte, sql } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db } from "@/db";
import { agentDecision, agentDecisionReview, agentRecommendation, assignment, classroom, enrollment, personaVersion, usageEvent, user } from "@/db/schema";
import {
  AGENT_STRATEGIES,
  type AgentConfig,
  CONFIGURABLE_TOOLS,
  type ConfigurableTool,
  type ReviewVerdict,
  explainReview,
  strategyAllowedByPolicy,
} from "@/lib/agent";
import { istanbulDate } from "@/lib/analytics";
import { assignmentPolicySchema, effectiveTeaching } from "@/lib/assignment";
import { personaConfigSchema } from "@/lib/persona";
import { uuidSchema } from "@/lib/validation";
import { agentPlatformAllowed, getAgentPolicy } from "@/server/agent/config";
import { personalizationAllowed } from "@/server/assessments/config";
import { miniAssessmentsEnabled } from "@/server/quizzes/config";
import { resourcesEnabled } from "@/server/resources/storage";
import { requireRole } from "@/server/session";

const DAY_MS = 86_400_000;

/** The admin's view: the platform switch, budgets and 30 days of counts (no content). */
export async function getAgentAdministration() {
  await requireRole("admin");
  const since = istanbulDate(new Date(Date.now() - 29 * DAY_MS));
  const [policy, [runs], [decisions], [classes]] = await Promise.all([
    getAgentPolicy(),
    db
      .select({ total: count(), failed: count(sql`case when ${usageEvent.status} = 'failed' then 1 end`) })
      .from(usageEvent)
      .where(and(eq(usageEvent.purpose, "agent"), gte(usageEvent.day, since))),
    db
      .select({ adapted: count(sql`case when ${agentDecision.outcome} = 'adapted' then 1 end`), fallback: count(sql`case when ${agentDecision.outcome} = 'fallback' then 1 end`) })
      .from(agentDecision)
      .where(gte(agentDecision.createdAt, sql`now() - interval '30 days'`)),
    db.select({ total: count() }).from(classroom).where(eq(classroom.agentEnabled, true)),
  ]);
  return { policy, deploymentAllowed: agentPlatformAllowed(), runs, decisions, classesEnabled: classes.total };
}

/**
 * The agent card of an assignment page: every switch, the teacher's configuration, what each tool
 * needs, and recent decisions with their explanations (current students only; codes and server
 * summaries, never conversation text).
 */
export async function getAssignmentAgent(classroomId: string, assignmentId: string) {
  const teacher = await requireRole("teacher");
  if (!uuidSchema.safeParse(classroomId).success || !uuidSchema.safeParse(assignmentId).success) notFound();
  const [row] = await db
    .select({
      id: assignment.id,
      revision: assignment.revision,
      archivedAt: assignment.archivedAt,
      agentEnabled: assignment.agentEnabled,
      agentConfig: assignment.agentConfig,
      sourcesMode: assignment.sourcesMode,
      personalization: assignment.personalization,
      policy: assignment.policy,
      personaConfig: personaVersion.config,
      classroomAgentEnabled: classroom.agentEnabled,
      personalizationEnabled: classroom.personalizationEnabled,
    })
    .from(assignment)
    .innerJoin(classroom, eq(classroom.id, assignment.classroomId))
    .innerJoin(personaVersion, eq(personaVersion.id, assignment.personaVersionId))
    .where(and(eq(assignment.id, assignmentId), eq(classroom.id, classroomId), eq(classroom.teacherId, teacher.id)));
  if (!row) notFound();

  const policy = await getAgentPolicy();
  const teaching = effectiveTeaching(personaConfigSchema.parse(row.personaConfig).teaching, assignmentPolicySchema.parse(row.policy));
  const prerequisites: Record<ConfigurableTool, { ok: boolean; note: string }> = {
    resources_search: {
      ok: (await resourcesEnabled()) && row.sourcesMode !== "off",
      note: row.sourcesMode === "off" ? "ödevin kaynak kullanımı kapalı" : await resourcesEnabled() ? "hazır" : "ders kaynakları bu ortamda kapalı",
    },
    performance_summary: {
      ok: (await personalizationAllowed()) && row.personalizationEnabled && row.personalization === "topic",
      note: !(await personalizationAllowed())
        ? "kişiselleştirme platformda kapalı"
        : !row.personalizationEnabled
          ? "sınıfın kişiselleştirme ayarı kapalı"
          : row.personalization !== "topic"
            ? "ödevin kişiselleştirme ayarı kapalı"
            : "hazır",
    },
    quizzes_available: { ok: await miniAssessmentsEnabled(), note: await miniAssessmentsEnabled() ? "hazır" : "mini değerlendirmeler bu ortamda kapalı" },
  };

  const [decisions, [totals], recommendations] = await Promise.all([
    db
      .select({
        id: agentDecision.id,
        studentName: user.name,
        outcome: agentDecision.outcome,
        fallbackReason: agentDecision.fallbackReason,
        strategy: agentDecision.strategy,
        steps: agentDecision.steps,
        explanation: agentDecision.explanation,
        createdAt: agentDecision.createdAt,
        reviewVerdict: agentDecisionReview.verdict,
        reviewStrategy: agentDecisionReview.correctedStrategy,
        reviewNote: agentDecisionReview.note,
      })
      .from(agentDecision)
      .innerJoin(user, eq(user.id, agentDecision.studentId))
      .innerJoin(enrollment, and(eq(enrollment.classroomId, agentDecision.classroomId), eq(enrollment.studentId, agentDecision.studentId)))
      .leftJoin(agentDecisionReview, eq(agentDecisionReview.decisionId, agentDecision.id))
      .where(eq(agentDecision.assignmentId, row.id))
      .orderBy(desc(agentDecision.createdAt))
      .limit(25),
    db
      .select({ adapted: count(sql`case when ${agentDecision.outcome} = 'adapted' then 1 end`), fallback: count(sql`case when ${agentDecision.outcome} = 'fallback' then 1 end`) })
      .from(agentDecision)
      .where(and(eq(agentDecision.assignmentId, row.id), gte(agentDecision.createdAt, sql`now() - interval '30 days'`))),
    db
      .select({ id: agentRecommendation.id, kind: agentRecommendation.kind, text: agentRecommendation.text, status: agentRecommendation.status, createdAt: agentRecommendation.createdAt })
      .from(agentRecommendation)
      .where(eq(agentRecommendation.assignmentId, row.id))
      .orderBy(desc(agentRecommendation.createdAt))
      .limit(10),
  ]);
  const config = row.agentConfig as AgentConfig | null;

  return {
    platform: { deploymentAllowed: agentPlatformAllowed(), enabled: agentPlatformAllowed() && policy.enabled },
    classroomEnabled: row.classroomAgentEnabled,
    assignment: { id: row.id, revision: row.revision, archived: Boolean(row.archivedAt), enabled: row.agentEnabled, config: row.agentConfig as AgentConfig | null },
    active: agentPlatformAllowed() && policy.enabled && row.classroomAgentEnabled && row.agentEnabled && row.agentConfig !== null,
    answerPolicy: teaching.answerPolicy,
    strategyOptions: AGENT_STRATEGIES.map((s) => ({ id: s, allowed: strategyAllowedByPolicy(s, teaching.answerPolicy) })),
    toolOptions: CONFIGURABLE_TOOLS.map((t) => ({ id: t, ...prerequisites[t] })),
    decisions: decisions.map(({ reviewVerdict, reviewStrategy, reviewNote, ...d }) => {
      const review = reviewVerdict ? { verdict: reviewVerdict as ReviewVerdict, correctedStrategy: reviewStrategy, note: reviewNote } : null;
      return { ...d, review, reviewExplanation: review ? explainReview(review) : null };
    }),
    /** Strategies a correction may choose: the teacher's own, within the answer policy. */
    correctionStrategies: (config?.strategies ?? []).filter((s) => strategyAllowedByPolicy(s, teaching.answerPolicy)),
    totals,
    recommendations,
  };
}

/** Whether the agent is on for a student's assignment (to tell the student), without details. */
export async function agentActiveFor(classroomId: string, assignmentId: string): Promise<boolean> {
  if (!agentPlatformAllowed() || !(await getAgentPolicy()).enabled) return false;
  const [row] = await db
    .select({ on: sql<boolean>`${assignment.agentEnabled} and ${classroom.agentEnabled} and ${assignment.agentConfig} is not null` })
    .from(assignment)
    .innerJoin(classroom, eq(classroom.id, assignment.classroomId))
    .where(and(eq(assignment.id, assignmentId), eq(classroom.id, classroomId)));
  return Boolean(row?.on);
}
