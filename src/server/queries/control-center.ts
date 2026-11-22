import "server-only";
import { and, asc, count, desc, eq, gte, inArray, or, sql, sum } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db } from "@/db";
import {
  assignment,
  assignmentResource,
  auditEvent,
  classroom,
  enrollment,
  learningResource,
  messageSource,
  persona,
  personaVersion,
  usageEvent,
  usageLimitRequest,
  user,
} from "@/db/schema";
import { istanbulDate } from "@/lib/analytics";
import { assignmentStatus } from "@/lib/assignment";
import { normalizeSupportRules } from "@/lib/assessment";
import { type PersonaConfig } from "@/lib/persona";
import { USAGE_LIMIT_KEYS, effectiveLimits, estimateTurnCost, normalizeOverrides, teacherMaximum } from "@/lib/usage";
import { uuidSchema } from "@/lib/validation";
import { assessmentsEnabled, personalizationAllowed } from "@/server/assessments/config";
import { webRobotEnabled } from "@/server/companion/config";
import { studentImagesEnabled } from "@/server/images/config";
import { transcriptAccessAllowed } from "@/server/privacy/config";
import { agentPlatformEnabled } from "@/server/agent/config";
import { miniAssessmentsEnabled, quizAiEnabled } from "@/server/quizzes/config";
import { resourcesEnabled } from "@/server/resources/storage";
import { classSupportSuggestions } from "@/server/queries/assessments";
import { requireRole } from "@/server/session";
import { getPlatformUsagePolicy } from "@/server/usage/policy";

const DAY_MS = 86_400_000;
const HISTORY_SHOWN = 25;

/** Usage totals over a period, with the estimate kept apart from what was counted. */
async function usageTotals(where: ReturnType<typeof and>) {
  const groups = await db
    .select({
      purpose: usageEvent.purpose,
      model: usageEvent.model,
      measured: usageEvent.tokensMeasured,
      turns: count(),
      voice: count(sql`case when ${usageEvent.voice} then 1 end`),
      images: count(sql`case when ${usageEvent.image} then 1 end`),
      failed: count(sql`case when ${usageEvent.status} = 'failed' then 1 end`),
      inputTokens: sum(usageEvent.inputTokens).mapWith(Number),
      outputTokens: sum(usageEvent.outputTokens).mapWith(Number),
      recordingSeconds: sum(usageEvent.recordingSeconds).mapWith(Number),
      spokenChars: sum(usageEvent.spokenChars).mapWith(Number),
    })
    .from(usageEvent)
    .where(where)
    .groupBy(usageEvent.purpose, usageEvent.model, usageEvent.tokensMeasured);
  const total = (purpose: "student" | "preview" | "assessment" | "agent") => {
    const rows = groups.filter((g) => g.purpose === purpose);
    return {
      turns: rows.reduce((s, r) => s + r.turns, 0),
      voice: rows.reduce((s, r) => s + r.voice, 0),
      images: rows.reduce((s, r) => s + r.images, 0),
      failed: rows.reduce((s, r) => s + r.failed, 0),
      tokens: rows.reduce((s, r) => s + (r.inputTokens || 0) + (r.outputTokens || 0), 0),
      /** Share of tokens reported by the provider (the rest are estimates from request size). */
      measuredTokens: rows.filter((r) => r.measured).reduce((s, r) => s + (r.inputTokens || 0) + (r.outputTokens || 0), 0),
      estimatedCost: rows.reduce(
        (s, r) =>
          s +
          estimateTurnCost({
            model: r.model,
            inputTokens: r.inputTokens || 0,
            outputTokens: r.outputTokens || 0,
            recordingSeconds: r.recordingSeconds || 0,
            spokenChars: r.spokenChars || 0,
          }),
        0,
      ),
    };
  };
  return { student: total("student"), preview: total("preview"), assessment: total("assessment"), agent: total("agent") };
}

/**
 * Everything the class's teacher controls about AI in one class, plus what the platform and
 * admins decide (read-only here). Only the class's own teacher; anyone else gets 404.
 */
export async function getControlCenter(classroomId: string) {
  const teacher = await requireRole("teacher");
  if (!uuidSchema.safeParse(classroomId).success) notFound();
  const [room] = await db
    .select({
      id: classroom.id,
      name: classroom.name,
      archivedAt: classroom.archivedAt,
      aiEnabled: classroom.aiEnabled,
      generalChatEnabled: classroom.generalChatEnabled,
      transcriptAccess: classroom.transcriptAccess,
      transcriptAccessBasis: classroom.transcriptAccessBasis,
      personalizationEnabled: classroom.personalizationEnabled,
      agentEnabled: classroom.agentEnabled,
      usageLimits: classroom.usageLimits,
      supportRules: classroom.supportRules,
    })
    .from(classroom)
    .where(and(eq(classroom.id, classroomId), eq(classroom.teacherId, teacher.id)));
  if (!room) notFound();

  const today = istanbulDate(new Date());
  const since7 = istanbulDate(new Date(Date.now() - 6 * DAY_MS));
  const since30 = istanbulDate(new Date(Date.now() - 29 * DAY_MS));
  const policy = await getPlatformUsagePolicy();
  const overrides = normalizeOverrides(room.usageLimits);
  const rules = normalizeSupportRules(room.supportRules);

  const [assignments, students, todayByStudent, todayTotals, week, month, requests, support] = await Promise.all([
    db
      .select({
        id: assignment.id,
        title: assignment.title,
        revision: assignment.revision,
        publishedAt: assignment.publishedAt,
        archivedAt: assignment.archivedAt,
        chatEnabled: assignment.chatEnabled,
        imagesEnabled: assignment.imagesEnabled,
        personalization: assignment.personalization,
        sourcesMode: assignment.sourcesMode,
        agentEnabled: assignment.agentEnabled,
        agentConfigured: sql<boolean>`${assignment.agentConfig} is not null`,
        policy: assignment.policy,
        personaId: persona.id,
        personaVersion: personaVersion.version,
        personaConfig: personaVersion.config,
      })
      .from(assignment)
      .innerJoin(personaVersion, eq(personaVersion.id, assignment.personaVersionId))
      .innerJoin(persona, eq(persona.id, personaVersion.personaId))
      .where(eq(assignment.classroomId, room.id))
      .orderBy(sql`${assignment.archivedAt} is not null`, desc(assignment.createdAt)),
    db
      .select({ id: user.id, name: user.name })
      .from(enrollment)
      .innerJoin(user, eq(user.id, enrollment.studentId))
      .where(eq(enrollment.classroomId, room.id))
      .orderBy(asc(user.name)),
    db
      .select({
        userId: usageEvent.userId,
        messages: count(),
        voice: count(sql`case when ${usageEvent.voice} then 1 end`),
        images: count(sql`case when ${usageEvent.image} then 1 end`),
      })
      .from(usageEvent)
      .where(and(eq(usageEvent.classroomId, room.id), eq(usageEvent.day, today), eq(usageEvent.purpose, "student")))
      .groupBy(usageEvent.userId),
    usageTotals(and(eq(usageEvent.classroomId, room.id), eq(usageEvent.day, today))),
    usageTotals(and(eq(usageEvent.classroomId, room.id), gte(usageEvent.day, since7))),
    usageTotals(and(eq(usageEvent.classroomId, room.id), gte(usageEvent.day, since30))),
    db
      .select()
      .from(usageLimitRequest)
      .where(eq(usageLimitRequest.classroomId, room.id))
      .orderBy(desc(usageLimitRequest.createdAt))
      .limit(5),
    (await assessmentsEnabled()) ? classSupportSuggestions(room.id, rules) : null,
  ]);

  // Teacher resources (Phase 7B): counts only.
  const [resourceRows, links, cited] = await Promise.all([
    db
      .select({ id: learningResource.id, archivedAt: learningResource.archivedAt, chunks: learningResource.chunkCount })
      .from(learningResource)
      .where(eq(learningResource.classroomId, room.id)),
    db
      .select({ assignmentId: assignmentResource.assignmentId, total: count() })
      .from(assignmentResource)
      .where(eq(assignmentResource.classroomId, room.id))
      .groupBy(assignmentResource.assignmentId),
    db
      .select({ total: count() })
      .from(messageSource)
      .innerJoin(learningResource, eq(learningResource.id, messageSource.resourceId))
      .where(
        and(
          eq(learningResource.classroomId, room.id),
          eq(messageSource.cited, true),
          sql`${messageSource.createdAt} > now() - interval '30 days'`,
        ),
      ),
  ]);
  const linkedResources = new Map(links.map((l) => [l.assignmentId, l.total]));

  // Settings history of this class, its assignments and resources (ids, field names and numbers only).
  const targets = [room.id, ...assignments.map((a) => a.id), ...requests.map((r) => r.id), ...resourceRows.map((r) => r.id)];
  const history = await db
    .select({ id: auditEvent.id, action: auditEvent.action, details: auditEvent.details, createdAt: auditEvent.createdAt, actorName: user.name })
    .from(auditEvent)
    .leftJoin(user, eq(user.id, auditEvent.actorId))
    .where(
      and(
        inArray(auditEvent.targetId, targets),
        or(
          sql`${auditEvent.action} like 'classroom.%'`,
          sql`${auditEvent.action} like 'assignment.%'`,
          sql`${auditEvent.action} like 'usage_limit_request.%'`,
          sql`${auditEvent.action} like 'resource.%'`,
        ),
      ),
    )
    .orderBy(desc(auditEvent.createdAt))
    .limit(HISTORY_SHOWN);

  const usedToday = new Map(todayByStudent.map((u) => [u.userId, u]));
  return {
    classroom: room,
    gates: {
      webRobot: await webRobotEnabled(),
      images: await studentImagesEnabled(),
      assessments: await assessmentsEnabled(),
      personalization: await personalizationAllowed(),
      transcripts: await transcriptAccessAllowed(),
      resources: await resourcesEnabled(),
      miniAssessments: await miniAssessmentsEnabled(),
      quizAi: await quizAiEnabled(),
      agent: await agentPlatformEnabled(),
    },
    resources: {
      active: resourceRows.filter((r) => !r.archivedAt).length,
      archived: resourceRows.filter((r) => r.archivedAt).length,
      chunks: resourceRows.reduce((sum, r) => sum + (r.archivedAt ? 0 : r.chunks), 0),
      citedLast30Days: cited[0]?.total ?? 0,
    },
    assignments: assignments.map((a) => ({
      ...a,
      resourceCount: linkedResources.get(a.id) ?? 0,
      status: assignmentStatus(a),
      personaName: (a.personaConfig as PersonaConfig).character.name,
      teaching: (a.personaConfig as PersonaConfig).teaching,
    })),
    limits: {
      effective: effectiveLimits(policy, overrides),
      overrides,
      policy,
      teacherMax: Object.fromEntries(USAGE_LIMIT_KEYS.map((k) => [k, teacherMaximum(policy, overrides, k)])) as Record<
        (typeof USAGE_LIMIT_KEYS)[number],
        number
      >,
    },
    usage: {
      today: todayTotals,
      week,
      month,
      students: students.map((s) => ({
        ...s,
        messages: usedToday.get(s.id)?.messages ?? 0,
        voice: usedToday.get(s.id)?.voice ?? 0,
        images: usedToday.get(s.id)?.images ?? 0,
      })),
    },
    requests,
    pendingRequest: requests.find((r) => r.status === "pending") ?? null,
    rules,
    support,
    history,
  };
}

/** Admin: the platform policy, open requests and platform-wide usage of the last 30 days. */
export async function getUsageAdministration() {
  await requireRole("admin");
  const since30 = istanbulDate(new Date(Date.now() - 29 * DAY_MS));
  const [policy, requests, month] = await Promise.all([
    getPlatformUsagePolicy(),
    db
      .select({
        id: usageLimitRequest.id,
        classroomId: usageLimitRequest.classroomId,
        classroomName: classroom.name,
        teacherName: user.name,
        requested: usageLimitRequest.requested,
        reason: usageLimitRequest.reason,
        status: usageLimitRequest.status,
        resolution: usageLimitRequest.resolution,
        createdAt: usageLimitRequest.createdAt,
        currentLimits: classroom.usageLimits,
      })
      .from(usageLimitRequest)
      .innerJoin(classroom, eq(classroom.id, usageLimitRequest.classroomId))
      .innerJoin(user, eq(user.id, usageLimitRequest.requestedById))
      .orderBy(sql`${usageLimitRequest.status} <> 'pending'`, desc(usageLimitRequest.createdAt))
      .limit(30),
    usageTotals(gte(usageEvent.day, since30)),
  ]);
  return {
    policy,
    requests: requests.map((r) => ({ ...r, effective: effectiveLimits(policy, normalizeOverrides(r.currentLimits)) })),
    month,
  };
}
