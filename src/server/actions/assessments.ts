"use server";

import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db";
import {
  type ImportPreview,
  assessmentCorrection,
  assessmentImport,
  assessmentRecord,
  classroom,
  enrollment,
  user,
} from "@/db/schema";
import type { ActionState } from "@/lib/action-state";
import { ASSESSMENT_LIMITS, CORRECTION_FIELDS, assessmentKey, normalizeText } from "@/lib/assessment";
import { istanbulDate } from "@/lib/analytics";
import { paragraph } from "@/lib/text-fields";
import { uuidSchema } from "@/lib/validation";
import { assessmentsEnabled, defaultAssessmentRetentionDays } from "@/server/assessments/config";
import { SPREADSHEET_LIMITS, SpreadsheetError, readCsv, readXlsx } from "@/server/assessments/spreadsheet";
import { checkSheet } from "@/server/assessments/validate";
import { recordAudit } from "@/server/audit";
import { consumeRateLimit } from "@/server/rate-limit";
import { requireRole } from "@/server/session";

const NOT_FOUND = "Sınıf bulunamadı.";
const IMPORT_NOT_FOUND = "Aktarım bulunamadı.";
const RECORD_NOT_FOUND = "Kayıt bulunamadı.";
/** An unconfirmed preview is cancelled after this. */
const PREVIEW_TTL_MS = 2 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

const uuidField = (formData: FormData, key: string) => {
  const parsed = uuidSchema.safeParse(formData.get(key));
  return parsed.success ? parsed.data : null;
};

/** The teacher's own class (archived classes are read-only). Admins don't import results. */
async function ownClassroom(executor: Executor, teacherId: string, classroomId: string) {
  if (!uuidSchema.safeParse(classroomId).success) return null;
  const [row] = await executor
    .select({ id: classroom.id, archivedAt: classroom.archivedAt, retentionDays: classroom.assessmentRetentionDays })
    .from(classroom)
    .where(and(eq(classroom.id, classroomId), eq(classroom.teacherId, teacherId)));
  return row ?? null;
}

/** Currently enrolled students: the only ids an import may name. */
async function roster(executor: Executor, classroomId: string): Promise<Map<string, string>> {
  const rows = await executor
    .select({ id: user.id, name: user.name })
    .from(enrollment)
    .innerJoin(user, eq(user.id, enrollment.studentId))
    .where(eq(enrollment.classroomId, classroomId));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** The uploaded name, reduced to a safe display label (no path, no control characters). */
function displayName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "dosya";
  return normalizeText(base.replace(/[\u0000-\u001f\u007f<>]/g, "")).slice(0, 120) || "dosya";
}

/**
 * Step 1: the teacher uploads a .xlsx or UTF-8 .csv for one of their own classes. The file is
 * read with strict limits, every row is checked against the class's current roster and existing
 * records, and the result is saved as a preview (the file itself is not kept). Nothing is
 * imported until the teacher confirms the preview.
 */
export async function previewAssessmentImportAction(
  classroomId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  if (!(await assessmentsEnabled())) return { error: "Ölçme sonuçları bu ortamda henüz kullanıma açılmadı." };
  const room = await ownClassroom(db, teacher.id, classroomId);
  if (!room) return { error: NOT_FOUND };
  if (room.archivedAt) return { error: "Arşivlenmiş bir sınıfa sonuç aktarılamaz." };

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Bir dosya seçin." };
  if (file.size > SPREADSHEET_LIMITS.maxFileBytes) return { error: "Dosya en fazla 512 KB olabilir." };
  const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase();
  if (extension === "xlsm" || extension === "xls" || extension === "xlsb") {
    return { error: "Makro içeren (.xlsm) ve eski Excel (.xls, .xlsb) dosyaları desteklenmez. .xlsx ya da UTF-8 .csv kullanın." };
  }
  if (extension !== "xlsx" && extension !== "csv") return { error: "Yalnızca .xlsx ve UTF-8 .csv dosyaları kabul edilir." };
  if (!(await consumeRateLimit(`assessment-preview:${teacher.id}`, 30, 3600))) {
    return { error: "Çok fazla dosya yüklediniz. Biraz bekleyip tekrar deneyin." };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  let sheet;
  try {
    sheet = extension === "xlsx" ? readXlsx(bytes) : readCsv(bytes);
  } catch (error) {
    if (error instanceof SpreadsheetError) return { error: error.message };
    throw error;
  }

  const students = await roster(db, room.id);
  const retentionDays = room.retentionDays ?? defaultAssessmentRetentionDays();
  const now = Date.now();
  const check = checkSheet(sheet, {
    roster: students,
    today: istanbulDate(new Date(now)),
    oldest: istanbulDate(new Date(now - retentionDays * DAY_MS)),
  });
  if (!check.ok) return { error: check.message };

  // Compare with what is already recorded: identical → nothing to add; different → conflict.
  const existing = check.rows.length
    ? await db
        .select({
          studentId: assessmentRecord.studentId,
          key: assessmentRecord.key,
          score: assessmentRecord.score,
          maxScore: assessmentRecord.maxScore,
        })
        .from(assessmentRecord)
        .where(
          and(
            eq(assessmentRecord.classroomId, room.id),
            inArray(assessmentRecord.studentId, [...new Set(check.rows.map((r) => r.studentId))]),
            inArray(assessmentRecord.key, [...new Set(check.rows.map((r) => r.key))]),
          ),
        )
    : [];
  const recorded = new Map(existing.map((r) => [`${r.studentId}|${r.key}`, r]));
  const preview: ImportPreview = {
    rows: check.rows.map((row) => {
      const match = recorded.get(`${row.studentId}|${row.key}`);
      const status = !match ? "new" : match.score === row.score && match.maxScore === row.maxScore ? "existing" : "conflict";
      return { ...row, status };
    }),
    errors: check.errors,
    duplicates: check.duplicates,
    warnings: check.warnings,
  };

  const [created] = await db
    .insert(assessmentImport)
    .values({
      classroomId: room.id,
      createdById: teacher.id,
      fileName: displayName(file.name),
      fileType: extension,
      contentHash: createHash("sha256").update(bytes).digest("hex"),
      preview,
      dataRows: check.dataRows,
      validRows: check.rows.length,
      errorRows: new Set(check.errors.map((e) => e.row)).size,
      expiresAt: new Date(now + PREVIEW_TTL_MS),
    })
    .returning({ id: assessmentImport.id });
  redirect(`/ogretmen/siniflar/${room.id}/olcme/aktarim/${created.id}`);
}

/**
 * Step 2: the teacher confirms a preview. Only rows that were new at preview time are written, and
 * only for students still enrolled; anything already recorded meanwhile is skipped (never
 * overwritten). One transaction; the audit log gets counts only.
 */
export async function confirmAssessmentImportAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const id = uuidField(formData, "importId");
  if (!id) return { error: IMPORT_NOT_FOUND };

  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ import: assessmentImport, archivedAt: classroom.archivedAt })
      .from(assessmentImport)
      .innerJoin(classroom, eq(classroom.id, assessmentImport.classroomId))
      .where(and(eq(assessmentImport.id, id), eq(classroom.teacherId, teacher.id)))
      .for("update", { of: assessmentImport });
    if (!row) return { error: IMPORT_NOT_FOUND };
    const imp = row.import;
    if (imp.status !== "preview" || !imp.preview) return { error: "Bu aktarım zaten sonuçlandırıldı." };
    if (imp.expiresAt.getTime() < Date.now()) return { error: "Önizlemenin süresi doldu. Dosyayı yeniden yükleyin." };
    if (row.archivedAt) return { error: "Arşivlenmiş bir sınıfa sonuç aktarılamaz." };

    const enrolled = await roster(tx, imp.classroomId);
    const candidates = imp.preview.rows.filter((r) => r.status === "new" && enrolled.has(r.studentId));
    const inserted = candidates.length
      ? await tx
          .insert(assessmentRecord)
          .values(
            candidates.map((r) => ({
              classroomId: imp.classroomId,
              studentId: r.studentId,
              importId: imp.id,
              title: r.title,
              subject: r.subject,
              topic: r.topic,
              score: r.score,
              maxScore: r.maxScore,
              assessmentDate: r.date,
              key: r.key,
              createdById: teacher.id,
            })),
          )
          .onConflictDoNothing({ target: [assessmentRecord.classroomId, assessmentRecord.studentId, assessmentRecord.key] })
          .returning({ id: assessmentRecord.id })
      : [];
    const skipped = imp.preview.rows.length - inserted.length;
    await tx
      .update(assessmentImport)
      .set({ status: "completed", preview: null, insertedCount: inserted.length, skippedCount: skipped, completedAt: new Date() })
      .where(eq(assessmentImport.id, imp.id));
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "assessment.import",
      targetType: "assessment_import",
      targetId: imp.id,
      details: { classroomId: imp.classroomId, inserted: inserted.length, skipped, errorRows: imp.errorRows },
    });
    return { inserted: inserted.length, skipped };
  });
  if ("error" in result) return { error: result.error };
  refresh();
  return {
    success: `${result.inserted} sonuç eklendi${result.skipped ? `; ${result.skipped} satır zaten kayıtlı ya da çakıştığı için atlandı` : ""}.`,
  };
}

/** Discards a preview: nothing was imported, and the checked rows are removed. */
export async function cancelAssessmentImportAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const id = uuidField(formData, "importId");
  if (!id) return { error: IMPORT_NOT_FOUND };
  const ownClasses = db.select({ id: classroom.id }).from(classroom).where(eq(classroom.teacherId, teacher.id));
  const done = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(assessmentImport)
      .set({ status: "cancelled", preview: null })
      .where(and(eq(assessmentImport.id, id), eq(assessmentImport.status, "preview"), inArray(assessmentImport.classroomId, ownClasses)))
      .returning({ id: assessmentImport.id, classroomId: assessmentImport.classroomId });
    if (!row) return null;
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "assessment.import_cancel",
      targetType: "assessment_import",
      targetId: row.id,
      details: { classroomId: row.classroomId },
    });
    return row;
  });
  if (!done) return { error: "Önizleme bulunamadı ya da zaten sonuçlandırıldı." };
  redirect(`/ogretmen/siniflar/${done.classroomId}/olcme`);
}

/**
 * Undoes a completed import: deletes every result it added (including ones corrected since,
 * together with their correction history). Results that were already recorded before it stay.
 */
export async function revertAssessmentImportAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const id = uuidField(formData, "importId");
  if (!id) return { error: IMPORT_NOT_FOUND };
  const ownClasses = db.select({ id: classroom.id }).from(classroom).where(eq(classroom.teacherId, teacher.id));

  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: assessmentImport.id, classroomId: assessmentImport.classroomId })
      .from(assessmentImport)
      .where(and(eq(assessmentImport.id, id), eq(assessmentImport.status, "completed"), inArray(assessmentImport.classroomId, ownClasses)))
      .for("update");
    if (!row) return null;
    const deleted = await tx.delete(assessmentRecord).where(eq(assessmentRecord.importId, row.id)).returning({ id: assessmentRecord.id });
    await tx
      .update(assessmentImport)
      .set({ status: "reverted", revertedCount: deleted.length, revertedAt: new Date() })
      .where(eq(assessmentImport.id, row.id));
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "assessment.import_revert",
      targetType: "assessment_import",
      targetId: row.id,
      details: { classroomId: row.classroomId, deleted: deleted.length },
    });
    return deleted.length;
  });
  if (result === null) return { error: "Aktarım bulunamadı ya da geri alınabilir durumda değil." };
  refresh();
  return { success: `Aktarım geri alındı: ${result} sonuç silindi.` };
}

const scoreField = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+([.,]\d{1,2})?$/, `${label} en fazla 2 ondalık basamaklı bir sayı olmalı.`)
    .transform((v) => Number(v.replace(",", ".")))
    .pipe(z.number().max(ASSESSMENT_LIMITS.maxScore, `${label} en fazla ${ASSESSMENT_LIMITS.maxScore} olabilir.`));

const correctionSchema = z
  .object({
    title: z.string().transform(normalizeText).pipe(z.string().min(1, "Ölçme adı boş olamaz.").max(ASSESSMENT_LIMITS.titleMax)),
    topic: z.string().transform(normalizeText).pipe(z.string().min(1, "Konu boş olamaz.").max(ASSESSMENT_LIMITS.topicMax)),
    score: scoreField("Puan"),
    maxScore: scoreField("En yüksek puan").refine((v) => v > 0, "En yüksek puan 0'dan büyük olmalı."),
    date: z.iso.date("Geçerli bir tarih girin."),
    reason: paragraph(300, "Düzeltme gerekçesi", 5),
  })
  .refine((v) => v.score <= v.maxScore, { path: ["score"], message: "Puan en yüksek puandan büyük olamaz." });

/** A record of a currently enrolled student in the teacher's own class, locked for change. */
async function ownRecord(tx: Executor, teacherId: string, recordId: string) {
  const [row] = await tx
    .select({ record: assessmentRecord })
    .from(assessmentRecord)
    .innerJoin(classroom, eq(classroom.id, assessmentRecord.classroomId))
    .innerJoin(
      enrollment,
      and(eq(enrollment.classroomId, assessmentRecord.classroomId), eq(enrollment.studentId, assessmentRecord.studentId)),
    )
    .where(and(eq(assessmentRecord.id, recordId), eq(classroom.teacherId, teacherId)))
    .for("update", { of: assessmentRecord });
  return row?.record ?? null;
}

/**
 * Corrects one result. Before/after values and the reason are kept in the record's correction
 * history (deleted with the record); the audit log only names the changed fields.
 */
export async function correctAssessmentAction(recordId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const values = Object.fromEntries(CORRECTION_FIELDS.map((k) => [k, String(formData.get(k) ?? "")]));
  if (!uuidSchema.safeParse(recordId).success) return { error: RECORD_NOT_FOUND, values };
  const parsed = correctionSchema.safeParse(values);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) (fieldErrors[String(issue.path[0])] ??= []).push(issue.message);
    return { error: "Lütfen formdaki hataları düzeltin.", fieldErrors, values };
  }
  const next = parsed.data;
  if (next.date > istanbulDate(new Date())) return { error: "Gelecekteki bir tarih olamaz.", fieldErrors: { date: ["Gelecekteki bir tarih olamaz."] }, values };

  const result = await db.transaction(async (tx) => {
    const record = await ownRecord(tx, teacher.id, recordId);
    if (!record) return { error: RECORD_NOT_FOUND };
    const before = { title: record.title, topic: record.topic, score: record.score, maxScore: record.maxScore, date: record.assessmentDate };
    const after = { title: next.title, topic: next.topic, score: next.score, maxScore: next.maxScore, date: next.date };
    const changes: Record<string, { from: string | number; to: string | number }> = {};
    for (const key of Object.keys(before) as (keyof typeof before)[]) {
      if (before[key] !== after[key]) changes[key] = { from: before[key], to: after[key] };
    }
    if (!Object.keys(changes).length) return { error: "Değişiklik yok." };
    const key = assessmentKey({ subject: record.subject, topic: after.topic, title: after.title, date: after.date });
    if (key !== record.key) {
      const [clash] = await tx
        .select({ id: assessmentRecord.id })
        .from(assessmentRecord)
        .where(
          and(
            eq(assessmentRecord.classroomId, record.classroomId),
            eq(assessmentRecord.studentId, record.studentId),
            eq(assessmentRecord.key, key),
          ),
        );
      if (clash) return { error: "Bu öğrencinin aynı ölçme (ad, konu, tarih) için başka bir kaydı var." };
    }
    await tx
      .update(assessmentRecord)
      .set({
        title: after.title,
        topic: after.topic,
        score: after.score,
        maxScore: after.maxScore,
        assessmentDate: after.date,
        key,
        revision: sql`${assessmentRecord.revision} + 1`,
      })
      .where(eq(assessmentRecord.id, record.id));
    await tx.insert(assessmentCorrection).values({ recordId: record.id, correctedById: teacher.id, changes, reason: next.reason });
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "assessment.correct",
      targetType: "assessment_record",
      targetId: record.id,
      details: { classroomId: record.classroomId, fields: Object.keys(changes), revision: record.revision + 1 },
    });
    return { ok: true };
  });
  if ("error" in result) return { error: result.error, values };
  refresh();
  return { success: "Sonuç düzeltildi; önceki değerler düzeltme geçmişinde." };
}

/** Deletes one result (with its correction history). */
export async function deleteAssessmentAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const id = uuidField(formData, "recordId");
  if (!id) return { error: RECORD_NOT_FOUND };
  const deleted = await db.transaction(async (tx) => {
    const record = await ownRecord(tx, teacher.id, id);
    if (!record) return false;
    await tx.delete(assessmentRecord).where(eq(assessmentRecord.id, record.id));
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "assessment.delete",
      targetType: "assessment_record",
      targetId: record.id,
      details: { classroomId: record.classroomId },
    });
    return true;
  });
  if (!deleted) return { error: RECORD_NOT_FOUND };
  refresh();
  return { success: "Sonuç silindi." };
}

/**
 * The class's personalization switch (owning teacher). Off by default. Assignments opt in
 * separately, and the platform gate PERSONALIZATION_ENABLED still applies.
 */
export async function setPersonalizationAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const id = uuidField(formData, "classroomId");
  if (!id) return { error: NOT_FOUND };
  const enabled = formData.get("enabled") === "true";
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(classroom)
      .set({ personalizationEnabled: enabled })
      .where(and(eq(classroom.id, id), eq(classroom.teacherId, teacher.id)))
      .returning({ id: classroom.id });
    if (row) {
      await recordAudit(tx, {
        actorId: teacher.id,
        action: enabled ? "classroom.personalization_enabled" : "classroom.personalization_disabled",
        targetType: "classroom",
        targetId: id,
      });
    }
    return row;
  });
  if (!updated) return { error: NOT_FOUND };
  refresh();
  return {
    success: enabled
      ? "Kişiselleştirme bu sınıfta açıldı. Yalnızca kişiselleştirmeyi ayrıca açtığınız ödevlerde kullanılır."
      : "Kişiselleştirme bu sınıfta kapatıldı; hiçbir ödevde ölçme sonucu kullanılmaz.",
  };
}
