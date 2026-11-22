import "server-only";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { assignment, classroom, personaVersion, quiz, quizAttempt, quizVersion } from "@/db/schema";
import { type AgentToolName, agentConfigSchema, strategyAllowedByPolicy } from "@/lib/agent";
import { assignmentPolicySchema, effectiveTeaching } from "@/lib/assignment";
import { percentOf, resultRange, textKey } from "@/lib/assessment";
import { personaConfigSchema } from "@/lib/persona";
import { resultsVisible } from "@/lib/quiz";
import { personalizationAllowed } from "@/server/assessments/config";
import { webRobotEnabled } from "@/server/companion/config";
import { studentContext } from "@/server/personalization/resolve";
import { miniAssessmentsEnabled } from "@/server/quizzes/config";
import { retrieveSources } from "@/server/resources/retrieve";
import { resourcesEnabled } from "@/server/resources/storage";
import { agentPlatformEnabled } from "./config";
import type { AgentDataSource, AgentScope, Authorization, PerformanceResult, QuizOption, RunContext } from "./types";

/** Everything a permission decision needs, read fresh from the database for this scope. */
async function loadFacts(scope: AgentScope) {
  const [row] = await db
    .select({
      publishedAt: assignment.publishedAt,
      archivedAt: assignment.archivedAt,
      chatEnabled: assignment.chatEnabled,
      agentEnabled: assignment.agentEnabled,
      agentConfig: assignment.agentConfig,
      sourcesMode: assignment.sourcesMode,
      personalization: assignment.personalization,
      subject: assignment.subject,
      topic: assignment.topic,
      policy: assignment.policy,
      personaConfig: personaVersion.config,
      teacherId: classroom.teacherId,
      classroomArchivedAt: classroom.archivedAt,
      aiEnabled: classroom.aiEnabled,
      classroomAgentEnabled: classroom.agentEnabled,
      personalizationEnabled: classroom.personalizationEnabled,
      enrolled: sql<boolean>`exists (select 1 from enrollment e where e.classroom_id = ${classroom.id} and e.student_id = ${scope.userId})`,
    })
    .from(assignment)
    .innerJoin(classroom, eq(classroom.id, assignment.classroomId))
    .innerJoin(personaVersion, eq(personaVersion.id, assignment.personaVersionId))
    .where(and(eq(assignment.id, scope.assignmentId), eq(classroom.id, scope.classroomId)));
  return row ?? null;
}

type Facts = NonNullable<Awaited<ReturnType<typeof loadFacts>>>;

/** All switches on, configured, and the user still allowed to use this assignment (or preview it). */
async function runAllowed(scope: AgentScope, facts: Facts | null): Promise<boolean> {
  if (!facts || !(await agentPlatformEnabled())) return false;
  if (!facts.classroomAgentEnabled || !facts.agentEnabled || !agentConfigSchema.safeParse(facts.agentConfig).success) return false;
  if (scope.purpose === "student") {
    return (
      scope.userRole === "student" &&
      facts.enrolled &&
      (await webRobotEnabled()) &&
      facts.aiEnabled &&
      !facts.classroomArchivedAt &&
      facts.publishedAt !== null &&
      !facts.archivedAt &&
      facts.chatEnabled
    );
  }
  return scope.userRole === "admin" || (scope.userRole === "teacher" && facts.teacherId === scope.userId);
}

async function toolAllowed(scope: AgentScope, facts: Facts, tool: AgentToolName): Promise<boolean> {
  if (tool === "strategy_select") return true;
  const config = agentConfigSchema.parse(facts.agentConfig);
  if (!config.tools.includes(tool)) return false;
  switch (tool) {
    // The teacher's existing controls still apply: sources need the assignment's source setting,
    // results need the platform, class and assignment personalization switches (students only).
    case "resources_search":
      return (await resourcesEnabled()) && facts.sourcesMode !== "off";
    case "performance_summary":
      return scope.purpose === "student" && (await personalizationAllowed()) && facts.personalizationEnabled && facts.personalization === "topic";
    case "quizzes_available":
      return miniAssessmentsEnabled();
  }
}

async function authorize(scope: AgentScope, tool: AgentToolName): Promise<Authorization> {
  const facts = await loadFacts(scope);
  if (!facts || !(await runAllowed(scope, facts))) return "disabled";
  return (await toolAllowed(scope, facts, tool)) ? "ok" : "not_allowed";
}

/** Each data method checks its own permission again, so no caller can skip the check. */
async function requireTool(scope: AgentScope, tool: AgentToolName) {
  const facts = await loadFacts(scope);
  if (!facts || !(await runAllowed(scope, facts)) || !(await toolAllowed(scope, facts, tool))) throw new Error(`agent tool ${tool} is not permitted`);
  return facts;
}

/** The production data source: the database, re-checking permissions on every call. */
export const dbAgentDataSource: AgentDataSource = {
  async context(scope): Promise<RunContext | "disabled"> {
    const facts = await loadFacts(scope);
    if (!facts || !(await runAllowed(scope, facts))) return "disabled";
    const config = agentConfigSchema.parse(facts.agentConfig);
    const persona = personaConfigSchema.parse(facts.personaConfig);
    const teaching = effectiveTeaching(persona.teaching, assignmentPolicySchema.parse(facts.policy));
    const usable = await Promise.all(config.tools.map((tool) => toolAllowed(scope, facts, tool)));
    return {
      // The run's allowlist offers only tools usable here and now (e.g. no result summary in a
      // teacher preview, no source search when the assignment's sources are off).
      config: { ...config, tools: config.tools.filter((_, i) => usable[i]) },
      allowedStrategies: config.strategies.filter((s) => strategyAllowedByPolicy(s, teaching.answerPolicy)),
      personaMethod: teaching.method,
      answerPolicy: teaching.answerPolicy,
      topic: facts.topic,
    };
  },

  authorize,

  async searchResources(scope, query, history) {
    await requireTool(scope, "resources_search");
    // Only resources linked to this assignment, in this class (see retrieveSources).
    return retrieveSources({ assignmentId: scope.assignmentId, classroomId: scope.classroomId }, query, history);
  },

  async performanceSummary(scope): Promise<PerformanceResult[]> {
    const facts = await requireTool(scope, "performance_summary");
    // Only the signed-in student (scope.userId), only this class, only this subject and topic.
    const official = (await studentContext(scope.classroomId, scope.userId, { subject: facts.subject, topic: facts.topic })).evidence.map(
      (r): PerformanceResult => ({ source: "official", topic: r.topic, date: r.date, range: resultRange(percentOf(r.score, r.maxScore)) }),
    );
    const attempts = await db
      .select({
        status: quizAttempt.status,
        finalScore: quizAttempt.finalScore,
        maxScore: quizAttempt.maxScore,
        submittedAt: quizAttempt.submittedAt,
        content: quizVersion.content,
        resultsReleasedAt: quiz.resultsReleasedAt,
        currentSettings: sql<{ releaseMode: "on_scoring" | "manual" } | null>`(select v.content->'settings' from quiz_version v where v.id = ${quiz.currentVersionId})`,
      })
      .from(quizAttempt)
      .innerJoin(quiz, eq(quiz.id, quizAttempt.quizId))
      .innerJoin(quizVersion, eq(quizVersion.id, quizAttempt.versionId))
      .where(and(eq(quizAttempt.studentId, scope.userId), eq(quizAttempt.classroomId, scope.classroomId), eq(quizAttempt.status, "scored")));
    const topic = textKey(facts.topic);
    const quizzes = attempts
      // Only results the student can see themselves (released), in this subject and topic.
      .filter((a) => a.finalScore !== null && resultsVisible(a, { releaseMode: (a.currentSettings ?? a.content.settings).releaseMode, resultsReleasedAt: a.resultsReleasedAt }))
      .filter((a) => a.content.subject === facts.subject && (!topic || textKey(a.content.topic) === topic))
      .map((a): PerformanceResult => ({
        source: "mini_assessment",
        topic: a.content.topic,
        date: a.submittedAt.toISOString().slice(0, 10),
        range: resultRange(percentOf(a.finalScore!, a.maxScore)),
      }));
    return [...official, ...quizzes].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  },

  async availableQuizzes(scope): Promise<QuizOption[]> {
    await requireTool(scope, "quizzes_available");
    const rows = await db
      .select({
        assignmentId: quiz.assignmentId,
        title: sql<string>`${quizVersion.content}->>'title'`,
        topic: sql<string>`${quizVersion.content}->>'topic'`,
        maxAttempts: sql<number>`(${quizVersion.content}->'settings'->>'maxAttempts')::int`,
        used: sql<number>`(select count(*)::int from quiz_attempt a where a.quiz_id = ${quiz.id} and a.student_id = ${scope.userId})`,
      })
      .from(quiz)
      .innerJoin(quizVersion, eq(quizVersion.id, quiz.currentVersionId))
      .innerJoin(classroom, eq(classroom.id, quiz.classroomId))
      .where(and(eq(quiz.classroomId, scope.classroomId), isNotNull(quiz.currentVersionId), isNull(quiz.archivedAt), isNull(classroom.archivedAt)));
    return rows
      .map((r) => ({
        title: r.title,
        topic: r.topic,
        linkedToAssignment: r.assignmentId === scope.assignmentId,
        // Previews have no student: attempts are unknown.
        attemptsLeft: scope.purpose === "student" ? Math.max(0, r.maxAttempts - r.used) : null,
      }))
      .sort((a, b) => Number(b.linkedToAssignment) - Number(a.linkedToAssignment))
      .slice(0, 5);
  },
};

