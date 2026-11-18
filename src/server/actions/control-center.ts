"use server";

import { and, eq, inArray } from "drizzle-orm";
import { refresh } from "next/cache";
import { db } from "@/db";
import { assignment, classroom, platformSetting, usageLimitRequest } from "@/db/schema";
import type { ActionState } from "@/lib/action-state";
import { PERSONALIZATION_MODES, SUPPORT_RULE_BOUNDS, type SupportRules, normalizeSupportRules } from "@/lib/assessment";
import { paragraph } from "@/lib/text-fields";
import {
  HARD_MAX,
  USAGE_LIMIT_KEYS,
  type UsageLimitKey,
  type UsageLimitOverrides,
  normalizeOverrides,
  teacherMaximum,
} from "@/lib/usage";
import { uuidSchema } from "@/lib/validation";
import { recordAudit } from "@/server/audit";
import { requireRole } from "@/server/session";
import { USAGE_POLICY_KEY, getPlatformUsagePolicy } from "@/server/usage/policy";

const NOT_FOUND = "Sınıf bulunamadı.";
const ASSIGNMENT_NOT_FOUND = "Ödev bulunamadı.";
const STALE = "Bu ödev başka bir yerde değiştirildi. Sayfayı yenileyip tekrar deneyin.";

const uuidField = (formData: FormData, key: string) => {
  const parsed = uuidSchema.safeParse(formData.get(key));
  return parsed.success ? parsed.data : null;
};

/** A whole positive number from a form field; "" means "not set". Anything else is invalid. */
function countField(formData: FormData, key: string): number | null | "invalid" {
  const raw = String(formData.get(key) ?? "").trim();
  if (!raw) return null;
  if (!/^\d{1,6}$/.test(raw)) return "invalid";
  const value = Number(raw);
  return value >= 1 ? value : "invalid";
}

/** The teacher's own class, locked for a settings change. */
async function ownClassroomForUpdate(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], teacherId: string, classroomId: string) {
  if (!uuidSchema.safeParse(classroomId).success) return null;
  const [row] = await tx
    .select({ id: classroom.id, usageLimits: classroom.usageLimits, supportRules: classroom.supportRules })
    .from(classroom)
    .where(and(eq(classroom.id, classroomId), eq(classroom.teacherId, teacherId)))
    .for("update");
  return row ?? null;
}

/**
 * Quick AI settings of one assignment, from the control center. Photos and personalization change
 * how the robot answers, so they behave exactly like saving the assignment form (revision check,
 * new revision, `assignment.update` audit). Chat availability only opens or closes the robot for
 * students (no new revision).
 */
export async function setAssignmentAiSettingAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const id = uuidField(formData, "assignmentId");
  const setting = String(formData.get("setting") ?? "");
  const value = String(formData.get("value") ?? "");
  const revision = Number(formData.get("revision"));
  if (!id) return { error: ASSIGNMENT_NOT_FOUND };
  const valid =
    ((setting === "chatEnabled" || setting === "imagesEnabled") && (value === "true" || value === "false")) ||
    (setting === "personalization" && (PERSONALIZATION_MODES as readonly string[]).includes(value));
  if (!valid) return { error: "Geçersiz ayar." };
  const ownClasses = db.select({ id: classroom.id }).from(classroom).where(eq(classroom.teacherId, teacher.id));

  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(assignment)
      .where(and(eq(assignment.id, id), inArray(assignment.classroomId, ownClasses)))
      .for("update");
    if (!row) return { error: ASSIGNMENT_NOT_FOUND };
    if (row.archivedAt) return { error: "Arşivlenmiş bir ödev değiştirilemez. Önce arşivden çıkarın." };

    if (setting === "chatEnabled") {
      const enabled = value === "true";
      if (row.chatEnabled === enabled) return { ok: true };
      await tx.update(assignment).set({ chatEnabled: enabled }).where(eq(assignment.id, id));
      await recordAudit(tx, {
        actorId: teacher.id,
        action: enabled ? "assignment.chat_enabled" : "assignment.chat_disabled",
        targetType: "assignment",
        targetId: id,
        details: { classroomId: row.classroomId },
      });
      return { ok: true };
    }

    if (row.revision !== revision) return { error: STALE };
    const next =
      setting === "imagesEnabled" ? { imagesEnabled: value === "true" } : { personalization: value as (typeof PERSONALIZATION_MODES)[number] };
    if (row[setting as "imagesEnabled" | "personalization"] === Object.values(next)[0]) return { ok: true };
    await tx
      .update(assignment)
      .set({ ...next, revision: row.revision + 1 })
      .where(eq(assignment.id, id));
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "assignment.update",
      targetType: "assignment",
      targetId: id,
      details: { fields: [setting], revision: row.revision + 1, ...next },
    });
    return { ok: true };
  });
  if ("error" in result) return { error: result.error };
  refresh();
  return { success: "Ödev ayarı kaydedildi." };
}

/**
 * The class's daily budgets. A teacher may set any value up to the platform default (or up to a
 * higher value an admin approved for this class); an empty field returns to the platform default.
 * Higher values need an admin-approved request. The ceiling is enforced again at every turn.
 */
export async function updateClassUsageLimitsAction(classroomId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const values = Object.fromEntries(USAGE_LIMIT_KEYS.map((k) => [k, String(formData.get(k) ?? "")]));
  const policy = await getPlatformUsagePolicy();

  const result = await db.transaction(async (tx) => {
    const room = await ownClassroomForUpdate(tx, teacher.id, classroomId);
    if (!room) return { error: NOT_FOUND };
    const current = normalizeOverrides(room.usageLimits);
    const next: UsageLimitOverrides = {};
    const fieldErrors: Record<string, string[]> = {};
    for (const key of USAGE_LIMIT_KEYS) {
      const value = countField(formData, key);
      if (value === null) continue;
      const max = teacherMaximum(policy, current, key);
      if (value === "invalid") fieldErrors[key] = ["1 ya da daha büyük bir tam sayı girin."];
      else if (value > max) fieldErrors[key] = [`En fazla ${max}. Daha yüksek bir değer için yöneticiden onay isteyin.`];
      else next[key] = value;
    }
    if (Object.keys(fieldErrors).length) return { error: "Lütfen formdaki hataları düzeltin.", fieldErrors };
    const changed = USAGE_LIMIT_KEYS.filter((k) => current[k] !== next[k]);
    if (!changed.length) return { ok: true };
    await tx.update(classroom).set({ usageLimits: next }).where(eq(classroom.id, room.id));
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "classroom.usage_limits_changed",
      targetType: "classroom",
      targetId: room.id,
      details: Object.fromEntries(changed.map((k) => [k, { from: current[k] ?? null, to: next[k] ?? null }])),
    });
    return { ok: true };
  });
  if ("error" in result) return { ...result, values };
  refresh();
  return { success: "Sınıfın günlük kullanım sınırları kaydedildi." };
}

/**
 * A teacher asks for budgets above what they may set themselves. Only values within the platform
 * ceiling can be requested; an admin approves or rejects. One open request per class.
 */
export async function requestUsageLimitChangeAction(classroomId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const values = Object.fromEntries([...USAGE_LIMIT_KEYS, "reason"].map((k) => [k, String(formData.get(k) ?? "")]));
  const reason = paragraph(300, "Gerekçe", 10).safeParse(values.reason);
  const policy = await getPlatformUsagePolicy();

  const result = await db.transaction(async (tx) => {
    const room = await ownClassroomForUpdate(tx, teacher.id, classroomId);
    if (!room) return { error: NOT_FOUND };
    const current = normalizeOverrides(room.usageLimits);
    const requested: UsageLimitOverrides = {};
    const fieldErrors: Record<string, string[]> = {};
    for (const key of USAGE_LIMIT_KEYS) {
      const value = countField(formData, key);
      if (value === null) continue;
      if (value === "invalid") fieldErrors[key] = ["1 ya da daha büyük bir tam sayı girin."];
      else if (value > policy.ceilings[key]) fieldErrors[key] = [`Platform üst sınırı ${policy.ceilings[key]}; daha fazlası istenemez.`];
      else if (value <= teacherMaximum(policy, current, key)) fieldErrors[key] = ["Bu değeri onay gerekmeden kendiniz ayarlayabilirsiniz."];
      else requested[key] = value;
    }
    if (!reason.success) fieldErrors.reason = [reason.error.issues[0]?.message ?? "Gerekçe girin."];
    if (Object.keys(fieldErrors).length) return { error: "Lütfen formdaki hataları düzeltin.", fieldErrors };
    if (!Object.keys(requested).length) return { error: "En az bir sınır için yeni bir değer girin." };

    const [pending] = await tx
      .select({ id: usageLimitRequest.id })
      .from(usageLimitRequest)
      .where(and(eq(usageLimitRequest.classroomId, room.id), eq(usageLimitRequest.status, "pending")));
    if (pending) return { error: "Bu sınıf için bekleyen bir talep var. Sonuçlanınca yenisini gönderebilirsiniz." };
    const [row] = await tx
      .insert(usageLimitRequest)
      .values({ classroomId: room.id, requestedById: teacher.id, requested, reason: reason.data! })
      .returning({ id: usageLimitRequest.id });
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "usage_limit_request.create",
      targetType: "usage_limit_request",
      targetId: row.id,
      details: { classroomId: room.id, requested },
    });
    return { ok: true };
  });
  if ("error" in result) return { ...result, values };
  refresh();
  return { success: "Talebiniz yöneticiye iletildi." };
}

/** The class's support-suggestion rule, within SUPPORT_RULE_BOUNDS (class suggestions need ≥ 5 students). */
export async function updateSupportRulesAction(classroomId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const keys = Object.keys(SUPPORT_RULE_BOUNDS) as (keyof SupportRules)[];
  const values = Object.fromEntries(keys.map((k) => [k, String(formData.get(k) ?? "")]));
  const next: Partial<SupportRules> = {};
  const fieldErrors: Record<string, string[]> = {};
  for (const key of keys) {
    const value = countField(formData, key);
    const { min, max } = SUPPORT_RULE_BOUNDS[key];
    if (value === null) continue;
    if (value === "invalid" || value < min || value > max) fieldErrors[key] = [`${min} ile ${max} arasında bir tam sayı girin.`];
    else next[key] = value;
  }
  if (Object.keys(fieldErrors).length) return { error: "Lütfen formdaki hataları düzeltin.", fieldErrors, values };

  const result = await db.transaction(async (tx) => {
    const room = await ownClassroomForUpdate(tx, teacher.id, classroomId);
    if (!room) return { error: NOT_FOUND };
    const before = normalizeSupportRules(room.supportRules);
    const after = normalizeSupportRules(next);
    const changed = keys.filter((k) => before[k] !== after[k]);
    await tx.update(classroom).set({ supportRules: next }).where(eq(classroom.id, room.id));
    if (changed.length) {
      await recordAudit(tx, {
        actorId: teacher.id,
        action: "classroom.support_rules_changed",
        targetType: "classroom",
        targetId: room.id,
        details: Object.fromEntries(changed.map((k) => [k, { from: before[k], to: after[k] }])),
      });
    }
    return { ok: true };
  });
  if ("error" in result) return { error: result.error, values };
  refresh();
  return { success: "Destek önerisi kuralı kaydedildi." };
}

// ------------------------------------------------------------------ admin

/**
 * The platform policy (admins): a default and a ceiling for each budget, each within HARD_MAX.
 * Lowering a ceiling takes effect at once for every class (values above it are capped).
 */
export async function updatePlatformUsagePolicyAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireRole("admin");
  const names = USAGE_LIMIT_KEYS.flatMap((k) => [`default.${k}`, `ceiling.${k}`]);
  const values = Object.fromEntries(names.map((n) => [n, String(formData.get(n) ?? "")]));
  const defaults = {} as Record<UsageLimitKey, number>;
  const ceilings = {} as Record<UsageLimitKey, number>;
  const fieldErrors: Record<string, string[]> = {};
  for (const key of USAGE_LIMIT_KEYS) {
    const value = countField(formData, `default.${key}`);
    const ceiling = countField(formData, `ceiling.${key}`);
    if (typeof ceiling !== "number" || ceiling > HARD_MAX[key]) {
      fieldErrors[`ceiling.${key}`] = [`1 ile ${HARD_MAX[key]} arasında olmalı (kod içindeki mutlak sınır).`];
    } else ceilings[key] = ceiling;
    if (typeof value !== "number" || (typeof ceiling === "number" && value > ceiling)) {
      fieldErrors[`default.${key}`] = ["1 ile üst sınır arasında olmalı."];
    } else defaults[key] = value;
  }
  if (Object.keys(fieldErrors).length) return { error: "Lütfen formdaki hataları düzeltin.", fieldErrors, values };

  const before = await getPlatformUsagePolicy();
  const changed = USAGE_LIMIT_KEYS.filter((k) => before.defaults[k] !== defaults[k] || before.ceilings[k] !== ceilings[k]);
  await db.transaction(async (tx) => {
    await tx
      .insert(platformSetting)
      .values({ key: USAGE_POLICY_KEY, value: { defaults, ceilings }, updatedById: admin.id })
      .onConflictDoUpdate({ target: platformSetting.key, set: { value: { defaults, ceilings }, updatedById: admin.id, updatedAt: new Date() } });
    if (changed.length) {
      await recordAudit(tx, {
        actorId: admin.id,
        action: "platform.usage_policy_changed",
        targetType: "platform",
        targetId: USAGE_POLICY_KEY,
        details: Object.fromEntries(
          changed.map((k) => [k, { default: { from: before.defaults[k], to: defaults[k] }, ceiling: { from: before.ceilings[k], to: ceilings[k] } }]),
        ),
      });
    }
  });
  refresh();
  return { success: "Platform kullanım politikası kaydedildi." };
}

/** An admin approves (values capped by the current ceiling) or rejects (with a reason) a request. */
export async function resolveUsageLimitRequestAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireRole("admin");
  const id = uuidField(formData, "requestId");
  const approve = formData.get("decision") === "approve";
  if (!id) return { error: "Talep bulunamadı." };
  const resolution = paragraph(300, "Gerekçe", approve ? 0 : 5).safeParse(String(formData.get("resolution") ?? ""));
  if (!resolution.success) return { error: resolution.error.issues[0]?.message ?? "Gerekçe girin." };
  const policy = await getPlatformUsagePolicy();

  const done = await db.transaction(async (tx) => {
    const [request] = await tx
      .select()
      .from(usageLimitRequest)
      .where(and(eq(usageLimitRequest.id, id), eq(usageLimitRequest.status, "pending")))
      .for("update");
    if (!request) return null;
    let granted: UsageLimitOverrides = {};
    if (approve) {
      const [room] = await tx.select({ usageLimits: classroom.usageLimits }).from(classroom).where(eq(classroom.id, request.classroomId)).for("update");
      const requested = normalizeOverrides(request.requested);
      granted = Object.fromEntries(
        (Object.keys(requested) as UsageLimitKey[]).map((k) => [k, Math.min(requested[k]!, policy.ceilings[k])]),
      ) as UsageLimitOverrides;
      await tx
        .update(classroom)
        .set({ usageLimits: { ...normalizeOverrides(room?.usageLimits), ...granted } })
        .where(eq(classroom.id, request.classroomId));
    }
    await tx
      .update(usageLimitRequest)
      .set({
        status: approve ? "approved" : "rejected",
        resolvedAt: new Date(),
        resolvedById: admin.id,
        resolution: resolution.data || null,
      })
      .where(eq(usageLimitRequest.id, id));
    await recordAudit(tx, {
      actorId: admin.id,
      action: approve ? "usage_limit_request.approve" : "usage_limit_request.reject",
      targetType: "usage_limit_request",
      targetId: id,
      details: { classroomId: request.classroomId, ...(approve ? { granted } : {}) },
    });
    return true;
  });
  if (!done) return { error: "Talep bulunamadı ya da zaten sonuçlandı." };
  refresh();
  return { success: approve ? "Talep onaylandı; sınıfın sınırları güncellendi." : "Talep reddedildi; gerekçe öğretmene gösterilir." };
}
