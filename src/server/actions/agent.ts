"use server";

import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { db } from "@/db";
import {
  agentDecision,
  agentDecisionReview,
  agentPlan,
  agentRecommendation,
  assignment,
  classroom,
  enrollment,
  learningMessage,
  learningSession,
  personaVersion,
  platformSetting,
} from "@/db/schema";
import type { ActionState } from "@/lib/action-state";
import {
  AGENT_POLICY_BOUNDS,
  AGENT_STRATEGIES,
  AGENT_STRATEGY_LABELS,
  type AgentConfig,
  type AgentStrategy,
  CONFIGURABLE_TOOLS,
  REVIEW_VERDICTS,
  type ReviewVerdict,
  type SessionPlan,
  agentConfigSchema,
  strategyAllowedByPolicy,
} from "@/lib/agent";
import { assignmentPolicySchema, effectiveTeaching } from "@/lib/assignment";
import { personaConfigSchema } from "@/lib/persona";
import { uuidSchema } from "@/lib/validation";
import { AGENT_POLICY_KEY, agentPlatformAllowed, getAgentPolicy } from "@/server/agent/config";
import { applyCorrection, isSessionPlan } from "@/server/agent/plan";
import { RECOMMENDATION_MIN_STUDENTS, draftRecommendations } from "@/server/agent/recommendations";
import { recordAudit } from "@/server/audit";
import { requireRole } from "@/server/session";

const ASSIGNMENT_NOT_FOUND = "Ödev bulunamadı.";

function uuidField(formData: FormData, name: string): string | null {
  const parsed = uuidSchema.safeParse(formData.get(name));
  return parsed.success ? parsed.data : null;
}

const ownClassrooms = (teacherId: string) => db.select({ id: classroom.id }).from(classroom).where(eq(classroom.teacherId, teacherId));

/** The platform switch and daily run budgets (admin only). The switch is on by default. */
export async function updateAgentPolicyAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireRole("admin");
  const enabled = formData.get("enabled") === "on";
  const numbers: Record<string, number> = {};
  for (const key of ["studentRunsPerDay", "classRunsPerDay"] as const) {
    const value = Number(formData.get(key));
    const { min, max } = AGENT_POLICY_BOUNDS[key];
    if (!Number.isInteger(value) || value < min || value > max) return { error: `Günlük sınırlar ${min}-${max} arasında bir tam sayı olmalı.` };
    numbers[key] = value;
  }
  // Per-run caps (Phase 8B). Missing fields keep the stored values.
  const stored = await getAgentPolicy();
  const runTokens = formData.has("maxRunTokens") ? Number(formData.get("maxRunTokens")) : stored.maxRunTokens;
  const tokenBounds = AGENT_POLICY_BOUNDS.maxRunTokens;
  if (!Number.isInteger(runTokens) || runTokens < tokenBounds.min || runTokens > tokenBounds.max) {
    return { error: `Çalışma başına token sınırı ${tokenBounds.min}-${tokenBounds.max} arasında bir tam sayı olmalı.` };
  }
  const runCost = formData.has("maxRunCostUsd") ? Number(formData.get("maxRunCostUsd")) : stored.maxRunCostUsd;
  const costBounds = AGENT_POLICY_BOUNDS.maxRunCostUsd;
  if (!Number.isFinite(runCost) || runCost < costBounds.min || runCost > costBounds.max) {
    return { error: `Çalışma başına maliyet sınırı ${costBounds.min}-${costBounds.max} USD arasında olmalı.` };
  }
  if (enabled && !agentPlatformAllowed()) return { error: "Bu ortamda ajan dağıtım ayarıyla kapalı (AGENTIC_ENABLED=0)." };
  const value = {
    enabled,
    studentRunsPerDay: numbers.studentRunsPerDay,
    classRunsPerDay: numbers.classRunsPerDay,
    maxRunTokens: runTokens,
    maxRunCostUsd: Math.round(runCost * 10_000) / 10_000,
  };
  await db.transaction(async (tx) => {
    const before = await getAgentPolicy(tx);
    await tx
      .insert(platformSetting)
      .values({ key: AGENT_POLICY_KEY, value, updatedById: admin.id })
      .onConflictDoUpdate({ target: platformSetting.key, set: { value, updatedById: admin.id, updatedAt: new Date() } });
    await recordAudit(tx, {
      actorId: admin.id,
      action: "platform.agentic_changed",
      targetType: "platform",
      targetId: AGENT_POLICY_KEY,
      details: { from: before, to: value },
    });
  });
  refresh();
  return { success: enabled ? "Öğretmen denetimli ajan platformda açıldı; sınıf ve ödev düzeyinde öğretmen ayrıca açmalı." : "Ajan platformda kapatıldı." };
}

/** The class switch (teacher). Switching it off applies to the next step of any running decision. */
export async function setClassroomAgentAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const classroomId = uuidField(formData, "classroomId");
  if (!classroomId) return { error: "Sınıf bulunamadı." };
  const enabled = formData.get("enabled") === "true";
  const changed = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(classroom)
      .set({ agentEnabled: enabled })
      .where(and(eq(classroom.id, classroomId), eq(classroom.teacherId, teacher.id)))
      .returning({ id: classroom.id });
    if (!row) return false;
    await recordAudit(tx, {
      actorId: teacher.id,
      action: enabled ? "classroom.agent_enabled" : "classroom.agent_disabled",
      targetType: "classroom",
      targetId: classroomId,
    });
    return true;
  });
  if (!changed) return { error: "Sınıf bulunamadı." };
  refresh();
  return { success: enabled ? "Ajan sınıfta açıldı. Her ödev için ayrıca yapılandırıp açmanız gerekir." : "Ajan sınıfta kapatıldı; sonraki mesajlar sabit personayla yanıtlanır." };
}

/**
 * The teacher's explicit configuration of one assignment: which read-only tools, which strategies,
 * how many steps, and whether it is on. Saving bumps the revision (students' next turn starts a new
 * session). Strategies the assignment's answer policy forbids are refused.
 */
export async function saveAssignmentAgentAction(assignmentId: string, revision: number, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  if (!uuidSchema.safeParse(assignmentId).success) return { error: ASSIGNMENT_NOT_FOUND };
  const parsed = agentConfigSchema.safeParse({
    tools: formData.getAll("tool").map(String).filter((t) => (CONFIGURABLE_TOOLS as readonly string[]).includes(t)),
    strategies: formData.getAll("strategy").map(String).filter((s) => (AGENT_STRATEGIES as readonly string[]).includes(s)),
    maxSteps: Number(formData.get("maxSteps")),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Geçersiz ayar." };
  const config: AgentConfig = { ...parsed.data, tools: [...new Set(parsed.data.tools)], strategies: [...new Set(parsed.data.strategies)] };
  const enabled = formData.get("enabled") === "on";

  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ assignment, personaConfig: personaVersion.config })
      .from(assignment)
      .innerJoin(personaVersion, eq(personaVersion.id, assignment.personaVersionId))
      .where(and(eq(assignment.id, assignmentId), inArray(assignment.classroomId, ownClassrooms(teacher.id))))
      .for("update", { of: assignment });
    if (!row) return { error: ASSIGNMENT_NOT_FOUND };
    const a = row.assignment;
    if (a.archivedAt) return { error: "Arşivlenmiş bir ödev değiştirilemez. Önce arşivden çıkarın." };
    if (a.revision !== revision) return { error: "Bu ödev siz düzenlerken başka bir yerde değiştirildi. Sayfayı yenileyip tekrar deneyin." };
    const teaching = effectiveTeaching(personaConfigSchema.parse(row.personaConfig).teaching, assignmentPolicySchema.parse(a.policy));
    const forbidden = config.strategies.filter((s) => !strategyAllowedByPolicy(s, teaching.answerPolicy));
    if (forbidden.length) {
      return { error: `Bu ödevin cevap politikası şu stratejiye izin vermiyor: ${forbidden.map((s) => AGENT_STRATEGY_LABELS[s]).join(", ")}.` };
    }
    const fields = [
      ...(JSON.stringify(a.agentConfig) !== JSON.stringify(config) ? ["agentConfig"] : []),
      ...(a.agentEnabled !== enabled ? ["agentEnabled"] : []),
    ];
    if (!fields.length) return { ok: true as const };
    await tx
      .update(assignment)
      .set({ agentConfig: config, agentEnabled: enabled, revision: a.revision + 1 })
      .where(eq(assignment.id, a.id));
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "assignment.update",
      targetType: "assignment",
      targetId: a.id,
      details: { fields, revision: a.revision + 1, agentEnabled: enabled, agentConfig: config },
    });
    return { ok: true as const };
  });
  if ("error" in result) return { error: result.error };
  refresh();
  return { success: enabled ? "Ajan ayarları kaydedildi ve bu ödevde açıldı." : "Ajan ayarları kaydedildi (ödevde kapalı)." };
}

/** Immediate stop for one assignment (no revision check, no new session): the next step falls back. */
export async function disableAssignmentAgentAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const assignmentId = uuidField(formData, "assignmentId");
  if (!assignmentId) return { error: ASSIGNMENT_NOT_FOUND };
  const changed = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(assignment)
      .set({ agentEnabled: false })
      .where(and(eq(assignment.id, assignmentId), inArray(assignment.classroomId, ownClassrooms(teacher.id)), eq(assignment.agentEnabled, true)))
      .returning({ id: assignment.id, classroomId: assignment.classroomId });
    if (!row) return false;
    await recordAudit(tx, { actorId: teacher.id, action: "assignment.agent_disabled", targetType: "assignment", targetId: row.id, details: { classroomId: row.classroomId } });
    return true;
  });
  if (!changed) return { error: "Ajan bu ödevde zaten kapalı ya da ödev bulunamadı." };
  refresh();
  return { success: "Ajan bu ödevde hemen kapatıldı; sonraki mesajlar sabit personayla yanıtlanır." };
}

const REVIEW_NOT_FOUND = "Karar bulunamadı ya da artık görüntülenemiyor.";

/**
 * The teacher's review of one agent decision (approve, reject or correct, with an optional note).
 * Only the class teacher, only for a currently enrolled student. Effects are limited to that
 * learning session: a rejection stops the agent there (the fixed persona answers); a correction
 * sets the session's next support to an allowed strategy. Settings, global rules and models are
 * never changed. The audit log gets the codes, never the note.
 */
export async function reviewAgentDecisionAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const decisionId = uuidField(formData, "decisionId");
  if (!decisionId) return { error: REVIEW_NOT_FOUND };
  const verdict = String(formData.get("verdict") ?? "") as ReviewVerdict;
  if (!REVIEW_VERDICTS.includes(verdict)) return { error: "Bir değerlendirme seçin." };
  const note = String(formData.get("note") ?? "").trim();
  if (note.length > 500) return { error: "Not en fazla 500 karakter olabilir." };
  const corrected = verdict === "corrected" ? String(formData.get("strategy") ?? "") : null;
  if (corrected !== null && !(AGENT_STRATEGIES as readonly string[]).includes(corrected)) return { error: "Düzeltme için bir strateji seçin." };

  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: agentDecision.id,
        assignmentId: agentDecision.assignmentId,
        classroomId: agentDecision.classroomId,
        studentId: agentDecision.studentId,
        sessionId: learningMessage.sessionId,
        agentConfig: assignment.agentConfig,
        policy: assignment.policy,
        personaConfig: personaVersion.config,
        sessionPersonaVersionId: learningSession.personaVersionId,
        sessionRevision: learningSession.assignmentRevision,
      })
      .from(agentDecision)
      .innerJoin(classroom, eq(classroom.id, agentDecision.classroomId))
      .innerJoin(enrollment, and(eq(enrollment.classroomId, agentDecision.classroomId), eq(enrollment.studentId, agentDecision.studentId)))
      .innerJoin(learningMessage, eq(learningMessage.id, agentDecision.messageId))
      .innerJoin(learningSession, eq(learningSession.id, learningMessage.sessionId))
      .innerJoin(assignment, eq(assignment.id, agentDecision.assignmentId))
      .innerJoin(personaVersion, eq(personaVersion.id, assignment.personaVersionId))
      .where(and(eq(agentDecision.id, decisionId), eq(classroom.teacherId, teacher.id)))
      .for("update", { of: agentDecision });
    if (!row) return { error: REVIEW_NOT_FOUND };

    if (corrected) {
      // The correction must be a strategy the teacher allowed here and the answer policy permits.
      const config = agentConfigSchema.safeParse(row.agentConfig);
      const teaching = effectiveTeaching(personaConfigSchema.parse(row.personaConfig).teaching, assignmentPolicySchema.parse(row.policy));
      if (!config.success || !config.data.strategies.includes(corrected as AgentStrategy)) {
        return { error: "Bu strateji bu ödevin ajan ayarlarında izinli değil." };
      }
      if (!strategyAllowedByPolicy(corrected as AgentStrategy, teaching.answerPolicy)) return { error: "Bu ödevin cevap politikası bu stratejiye izin vermiyor." };
    }

    const [previous] = await tx.select({ verdict: agentDecisionReview.verdict }).from(agentDecisionReview).where(eq(agentDecisionReview.decisionId, row.id));
    await tx
      .insert(agentDecisionReview)
      .values({ decisionId: row.id, reviewerId: teacher.id, verdict, correctedStrategy: corrected, note: note || null })
      .onConflictDoUpdate({
        target: agentDecisionReview.decisionId,
        set: { reviewerId: teacher.id, verdict, correctedStrategy: corrected, note: note || null, updatedAt: new Date() },
      });

    // The effect on this session's plan only.
    const [stored] = await tx.select({ plan: agentPlan.plan }).from(agentPlan).where(eq(agentPlan.sessionId, row.sessionId)).for("update");
    const plan = stored && isSessionPlan(stored.plan) ? stored.plan : null;
    let next: SessionPlan | null = null;
    if (verdict === "rejected") {
      next = plan ? { ...plan, status: "paused", corrected: false } : { steps: [{ strategy: "concept_review", status: "skipped", setBy: "teacher" }], current: 0, status: "paused", adaptations: 0 };
    } else if (corrected) {
      next = plan
        ? applyCorrection(plan, corrected as AgentStrategy)
        : { steps: [{ strategy: corrected as AgentStrategy, status: "active", setBy: "teacher" }], current: 0, status: "active", adaptations: 0, corrected: true };
    }
    let sessionEffect: "none" | "paused" | "corrected" | "resumed" = "none";
    if (!next && previous?.verdict === "rejected" && plan?.status === "paused") {
      // The teacher changed their mind: the agent resumes in this session (a placeholder plan made
      // only to pause it is removed, so the next turn starts a fresh plan).
      sessionEffect = "resumed";
      if (plan.steps.every((step) => step.status === "skipped")) await tx.delete(agentPlan).where(eq(agentPlan.sessionId, row.sessionId));
      else next = { ...plan, status: "active" };
    }
    if (next) {
      sessionEffect = verdict === "rejected" ? "paused" : corrected ? "corrected" : "resumed";
      if (plan) {
        await tx.update(agentPlan).set({ plan: next, updatedAt: new Date() }).where(eq(agentPlan.sessionId, row.sessionId));
      } else if (row.sessionPersonaVersionId && row.sessionRevision !== null) {
        await tx.insert(agentPlan).values({
          sessionId: row.sessionId,
          classroomId: row.classroomId,
          assignmentId: row.assignmentId,
          studentId: row.studentId,
          personaVersionId: row.sessionPersonaVersionId,
          assignmentRevision: row.sessionRevision,
          plan: next,
        });
      }
    }
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "agent_decision.review",
      targetType: "agent_decision",
      targetId: row.id,
      details: { assignmentId: row.assignmentId, verdict, correctedStrategy: corrected, sessionEffect, hasNote: Boolean(note) },
    });
    return { ok: true as const, sessionEffect };
  });
  if ("error" in result) return { error: result.error };
  refresh();
  const effect = {
    none: "",
    paused: " Bu oturumda ajan durduruldu; öğrenciye sabit persona yanıt verecek.",
    corrected: " Öğrencinin bu oturumdaki sıradaki yanıtı düzeltmenize göre uyarlanacak.",
    resumed: " Bu oturumda ajan yeniden devrede.",
  }[result.sessionEffect];
  return { success: `Değerlendirmeniz kaydedildi.${effect} Genel ayarlar değişmedi.` };
}

/**
 * Drafts recommendations for one assignment from the last 30 days of decision records and reviews
 * (counts over at least the minimum group of current students; no names, no individual results).
 * Drafts are only text for the teacher: nothing about the assignment, grades or results changes.
 */
export async function draftAgentRecommendationsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const assignmentId = uuidField(formData, "assignmentId");
  if (!assignmentId) return { error: ASSIGNMENT_NOT_FOUND };
  const [owned] = await db
    .select({ id: assignment.id, classroomId: assignment.classroomId })
    .from(assignment)
    .where(and(eq(assignment.id, assignmentId), inArray(assignment.classroomId, ownClassrooms(teacher.id))));
  if (!owned) return { error: ASSIGNMENT_NOT_FOUND };

  const stats = await db
    .select({
      studentId: agentDecision.studentId,
      outcome: agentDecision.outcome,
      fallbackReason: agentDecision.fallbackReason,
      strategy: agentDecision.strategy,
      rationale: agentDecision.rationale,
      plan: agentDecision.plan,
      verdict: agentDecisionReview.verdict,
      correctedStrategy: agentDecisionReview.correctedStrategy,
    })
    .from(agentDecision)
    .innerJoin(enrollment, and(eq(enrollment.classroomId, agentDecision.classroomId), eq(enrollment.studentId, agentDecision.studentId)))
    .leftJoin(agentDecisionReview, eq(agentDecisionReview.decisionId, agentDecision.id))
    .where(and(eq(agentDecision.assignmentId, owned.id), gte(agentDecision.createdAt, sql`now() - interval '30 days'`)))
    .orderBy(desc(agentDecision.createdAt))
    .limit(2000);
  const drafts = draftRecommendations(
    stats.map((s) => ({ ...s, review: s.verdict ? { verdict: s.verdict, correctedStrategy: s.correctedStrategy } : null })),
    RECOMMENDATION_MIN_STUDENTS,
  );

  const created = await db.transaction(async (tx) => {
    // One open draft per kind: an unchanged situation doesn't pile up duplicates.
    const open = await tx
      .select({ kind: agentRecommendation.kind })
      .from(agentRecommendation)
      .where(and(eq(agentRecommendation.assignmentId, owned.id), eq(agentRecommendation.status, "draft")));
    const fresh = drafts.filter((d) => !open.some((o) => o.kind === d.kind));
    if (fresh.length) {
      await tx.insert(agentRecommendation).values(
        fresh.map((d) => ({ classroomId: owned.classroomId, assignmentId: owned.id, kind: d.kind, text: d.text, evidence: d.evidence, createdById: teacher.id })),
      );
    }
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "agent_recommendation.draft",
      targetType: "assignment",
      targetId: owned.id,
      details: { kinds: fresh.map((d) => d.kind), decisions: stats.length },
    });
    return fresh.length;
  });
  refresh();
  if (!drafts.length) return { success: `Şu an taslak öneri yok (en az ${RECOMMENDATION_MIN_STUDENTS} öğrencilik bir grup gerektiren örüntü bulunmadı).` };
  return { success: created ? `${created} taslak öneri hazırlandı. Hiçbir şey otomatik değiştirilmedi.` : "Yeni öneri yok; açık taslaklar zaten listede." };
}

/** The teacher marks a draft as read (acknowledged) or dismisses it. Nothing else changes. */
export async function resolveAgentRecommendationAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const id = uuidField(formData, "recommendationId");
  const status = formData.get("status") === "acknowledged" ? "acknowledged" : formData.get("status") === "dismissed" ? "dismissed" : null;
  if (!id || !status) return { error: "Öneri bulunamadı." };
  const changed = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(agentRecommendation)
      .set({ status, resolvedAt: new Date() })
      .where(and(eq(agentRecommendation.id, id), eq(agentRecommendation.status, "draft"), inArray(agentRecommendation.classroomId, ownClassrooms(teacher.id))))
      .returning({ id: agentRecommendation.id, kind: agentRecommendation.kind, assignmentId: agentRecommendation.assignmentId });
    if (!row) return false;
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "agent_recommendation.resolve",
      targetType: "assignment",
      targetId: row.assignmentId,
      details: { recommendationId: row.id, kind: row.kind, status },
    });
    return true;
  });
  if (!changed) return { error: "Öneri bulunamadı ya da zaten işlendi." };
  refresh();
  return { success: status === "acknowledged" ? "Öneri okundu olarak işaretlendi." : "Öneri kapatıldı." };
}
