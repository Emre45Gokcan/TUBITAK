"use server";

import { and, eq, inArray } from "drizzle-orm";
import { refresh } from "next/cache";
import { db } from "@/db";
import { assignment, classroom, evaluationRun, researchAccess, user } from "@/db/schema";
import type { ActionState } from "@/lib/action-state";
import { uuidSchema } from "@/lib/validation";
import { recordAudit } from "@/server/audit";
import { runEvaluation } from "@/server/evaluation/evaluate";
import { findExperiment } from "@/server/evaluation/experiments";
import { idLikeTokens, syntheticReportProblems } from "@/server/evaluation/guard";
import { renderMarkdown } from "@/server/evaluation/report";
import { consumeRateLimit } from "@/server/rate-limit";
import { researchViewer } from "@/server/research/access";
import { requireRole } from "@/server/session";

const NO_ACCESS = "Değerlendirme panosuna erişiminiz yok. Bir yöneticiden araştırma erişimi isteyin.";
/** Dashboard runs stay small (the CLI can run up to 10 repetitions). */
const MAX_DASHBOARD_REPETITIONS = 5;

/** Admin: grants dashboard access to an active admin or researcher account, with a basis. */
export async function grantResearchAccessAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireRole("admin");
  const userId = String(formData.get("userId") ?? "");
  const basis = String(formData.get("basis") ?? "").trim();
  if (basis.length < 20 || basis.length > 300) return { error: "Erişim gerekçesini 20-300 karakterle yazın (ör. proje ve onay bilgisi)." };
  const [target] = await db
    .select({ id: user.id, role: user.role })
    .from(user)
    .where(and(eq(user.id, userId), inArray(user.role, ["admin", "researcher"]), eq(user.status, "active")));
  if (!target) return { error: "Erişim yalnızca etkin yönetici ya da araştırmacı hesaplarına verilebilir." };
  await db.transaction(async (tx) => {
    await tx
      .insert(researchAccess)
      .values({ userId: target.id, grantedById: admin.id, basis })
      .onConflictDoUpdate({ target: researchAccess.userId, set: { grantedById: admin.id, basis, createdAt: new Date() } });
    // The basis text stays in the grant, never in the immutable log.
    await recordAudit(tx, { actorId: admin.id, action: "research_access.grant", targetType: "research_access", targetId: target.id, details: { role: target.role } });
  });
  refresh();
  return { success: "Araştırma erişimi verildi. Hesap yalnızca sentetik değerlendirme sonuçlarını görebilir." };
}

/** Admin: revokes dashboard access. */
export async function revokeResearchAccessAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireRole("admin");
  const userId = String(formData.get("userId") ?? "");
  const removed = await db.transaction(async (tx) => {
    const [row] = await tx.delete(researchAccess).where(eq(researchAccess.userId, userId)).returning({ userId: researchAccess.userId });
    if (!row) return false;
    await recordAudit(tx, { actorId: admin.id, action: "research_access.revoke", targetType: "research_access", targetId: row.userId });
    return true;
  });
  if (!removed) return { error: "Erişim bulunamadı." };
  refresh();
  return { success: "Araştırma erişimi kaldırıldı." };
}

/**
 * Before a report is stored: synthetic-only checks (pure), plus no id-like token may belong to a
 * real account, class or assignment. A report that fails is not stored.
 */
async function realDataProblems(serialized: string): Promise<string[]> {
  const problems = syntheticReportProblems(serialized);
  const tokens = idLikeTokens(serialized);
  const uuids = tokens.filter((t) => uuidSchema.safeParse(t).success);
  if (tokens.length) {
    const users = await db.select({ id: user.id }).from(user).where(inArray(user.id, tokens));
    if (users.length) problems.push("gerçek bir hesap kimliği var");
  }
  if (uuids.length) {
    const rooms = await db.select({ id: classroom.id }).from(classroom).where(inArray(classroom.id, uuids));
    const tasks = await db.select({ id: assignment.id }).from(assignment).where(inArray(assignment.id, uuids));
    if (rooms.length || tasks.length) problems.push("gerçek bir sınıf ya da ödev kimliği var");
  }
  return problems;
}

/**
 * Runs a preset synthetic evaluation (optionally with another seed or fewer repetitions) and
 * stores the report. Pure computation: no student data is read, no AI is called.
 */
export async function runEvaluationAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { user: viewer, granted } = await researchViewer();
  if (!granted) return { error: NO_ACCESS };
  const preset = findExperiment(String(formData.get("experimentId") ?? ""));
  if (!preset) return { error: "Bir deney seçin." };
  const seedField = String(formData.get("seed") ?? "").trim();
  const seed = seedField === "" ? preset.seed : Number(seedField);
  if (!Number.isInteger(seed) || seed < 0 || seed > 2_147_483_647) return { error: "Tohum 0 ile 2147483647 arasında bir tam sayı olmalı." };
  const repsField = String(formData.get("repetitions") ?? "").trim();
  const repetitions = repsField === "" ? Math.min(preset.repetitions, MAX_DASHBOARD_REPETITIONS) : Number(repsField);
  if (!Number.isInteger(repetitions) || repetitions < 1 || repetitions > MAX_DASHBOARD_REPETITIONS) {
    return { error: `Tekrar sayısı 1-${MAX_DASHBOARD_REPETITIONS} arasında olmalı.` };
  }
  if (!(await consumeRateLimit(`research:run:${viewer.id}`, 30, 3600))) return { error: "Çok fazla çalıştırma. Bir saat sonra tekrar deneyin." };

  const config = { ...preset, seed, repetitions };
  const { report } = await runEvaluation(config);
  const serialized = JSON.stringify(report);
  const problems = await realDataProblems(serialized);
  if (problems.length) return { error: `Rapor saklanmadı: ${problems.join("; ")}.` };
  await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(evaluationRun)
      .values({
        experimentId: config.id,
        title: config.title,
        seed,
        repetitions,
        configHash: report.configHash,
        scenarioSetVersion: report.scenarioSet.version,
        scenarioSetHash: report.scenarioSet.hash,
        config,
        report,
        reportMarkdown: renderMarkdown(report),
        createdById: viewer.id,
      })
      .returning({ id: evaluationRun.id });
    await recordAudit(tx, {
      actorId: viewer.id,
      action: "evaluation_run.create",
      targetType: "evaluation_run",
      targetId: row.id,
      details: { experimentId: config.id, seed, repetitions },
    });
  });
  refresh();
  return { success: `Değerlendirme tamamlandı (${config.id}, tohum ${seed}, ${repetitions} tekrar).` };
}

/** Deletes a stored run (synthetic results; anyone with research access). */
export async function deleteEvaluationRunAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { user: viewer, granted } = await researchViewer();
  if (!granted) return { error: NO_ACCESS };
  const id = uuidSchema.safeParse(formData.get("runId"));
  if (!id.success) return { error: "Çalıştırma bulunamadı." };
  const removed = await db.transaction(async (tx) => {
    const [row] = await tx.delete(evaluationRun).where(eq(evaluationRun.id, id.data)).returning({ id: evaluationRun.id, experimentId: evaluationRun.experimentId });
    if (!row) return false;
    await recordAudit(tx, { actorId: viewer.id, action: "evaluation_run.delete", targetType: "evaluation_run", targetId: row.id, details: { experimentId: row.experimentId } });
    return true;
  });
  if (!removed) return { error: "Çalıştırma bulunamadı." };
  refresh();
  return { success: "Çalıştırma silindi." };
}
