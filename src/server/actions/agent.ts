"use server";

import { and, eq, inArray } from "drizzle-orm";
import { refresh } from "next/cache";
import { db } from "@/db";
import { assignment, classroom, personaVersion, platformSetting } from "@/db/schema";
import type { ActionState } from "@/lib/action-state";
import {
  AGENT_POLICY_BOUNDS,
  AGENT_STRATEGIES,
  AGENT_STRATEGY_LABELS,
  type AgentConfig,
  CONFIGURABLE_TOOLS,
  agentConfigSchema,
  strategyAllowedByPolicy,
} from "@/lib/agent";
import { assignmentPolicySchema, effectiveTeaching } from "@/lib/assignment";
import { personaConfigSchema } from "@/lib/persona";
import { uuidSchema } from "@/lib/validation";
import { AGENT_POLICY_KEY, agentPlatformAllowed, getAgentPolicy } from "@/server/agent/config";
import { recordAudit } from "@/server/audit";
import { requireRole } from "@/server/session";

const ASSIGNMENT_NOT_FOUND = "Ödev bulunamadı.";

function uuidField(formData: FormData, name: string): string | null {
  const parsed = uuidSchema.safeParse(formData.get(name));
  return parsed.success ? parsed.data : null;
}

const ownClassrooms = (teacherId: string) => db.select({ id: classroom.id }).from(classroom).where(eq(classroom.teacherId, teacherId));

/** The platform switch and daily run budgets (admin only). Off by default. */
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
  if (enabled && !agentPlatformAllowed()) return { error: "Bu ortamda ajan dağıtım ayarıyla kapalı (AGENTIC_ENABLED)." };
  const value = { enabled, studentRunsPerDay: numbers.studentRunsPerDay, classRunsPerDay: numbers.classRunsPerDay };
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
