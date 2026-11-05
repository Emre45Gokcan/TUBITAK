"use server";

import { and, count, eq, isNull } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import {
  classroom,
  companionAudio,
  deletionRequest,
  enrollment,
  learningMessage,
  learningSession,
  responseReview,
  studentImage,
} from "@/db/schema";
import type { ActionState } from "@/lib/action-state";
import { MAX_RETENTION_DAYS, MIN_RETENTION_DAYS, REVIEW_VERDICTS } from "@/lib/privacy";
import { paragraph } from "@/lib/text-fields";
import { uuidSchema } from "@/lib/validation";
import { recordAudit } from "@/server/audit";
import { transcriptAccessAllowed } from "@/server/privacy/config";
import { cleanImageStorage, runRetentionCleanup } from "@/server/privacy/retention";
import { requireRole } from "@/server/session";

const uuidField = (formData: FormData, key: string) => {
  const parsed = uuidSchema.safeParse(formData.get(key));
  return parsed.success ? parsed.data : null;
};

const reviewSchema = z.object({
  messageId: z.uuid(),
  verdict: z.enum(REVIEW_VERDICTS, "Bir değerlendirme seçin."),
  note: paragraph(500, "Not"),
});

/**
 * A teacher's review of one robot reply in their own class, only where transcript access is
 * allowed. One review per teacher and reply (saving again replaces it). The note stays with the
 * review; the audit log records only the verdict.
 */
export async function reviewResponseAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const parsed = reviewSchema.safeParse({
    messageId: formData.get("messageId"),
    verdict: formData.get("verdict"),
    note: String(formData.get("note") ?? ""),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Geçersiz değerlendirme." };
  if (!transcriptAccessAllowed()) return { error: "Konuşma metinlerine erişim bu ortamda kapalı." };

  const [message] = await db
    .select({ id: learningMessage.id })
    .from(learningMessage)
    .innerJoin(learningSession, eq(learningSession.id, learningMessage.sessionId))
    .innerJoin(classroom, eq(classroom.id, learningSession.classroomId))
    .innerJoin(enrollment, and(eq(enrollment.classroomId, classroom.id), eq(enrollment.studentId, learningSession.studentId)))
    .where(
      and(
        eq(learningMessage.id, parsed.data.messageId),
        eq(learningMessage.role, "assistant"),
        eq(classroom.teacherId, teacher.id),
        eq(classroom.transcriptAccess, true),
      ),
    );
  if (!message) return { error: "Yanıt bulunamadı ya da değerlendirme bu sınıfta kapalı." };

  await db.transaction(async (tx) => {
    await tx
      .insert(responseReview)
      .values({ messageId: message.id, reviewerId: teacher.id, verdict: parsed.data.verdict, note: parsed.data.note || null })
      .onConflictDoUpdate({
        target: [responseReview.messageId, responseReview.reviewerId],
        set: { verdict: parsed.data.verdict, note: parsed.data.note || null },
      });
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "response.review",
      targetType: "learning_message",
      targetId: message.id,
      details: { verdict: parsed.data.verdict },
    });
  });
  refresh();
  return { success: "Değerlendirme kaydedildi." };
}

const privacySchema = z
  .object({
    transcriptAccess: z.boolean(),
    transcriptAccessBasis: paragraph(300, "Dayanak"),
    retentionDays: z.preprocess(
      (value) => (value === "" ? null : value),
      z.coerce
        .number()
        .int("Saklama süresi tam gün olmalı.")
        .min(MIN_RETENTION_DAYS, `Saklama süresi ${MIN_RETENTION_DAYS}-${MAX_RETENTION_DAYS} gün olmalı.`)
        .max(MAX_RETENTION_DAYS, `Saklama süresi ${MIN_RETENTION_DAYS}-${MAX_RETENTION_DAYS} gün olmalı.`)
        .nullable(),
    ),
  })
  .refine((v) => !v.transcriptAccess || v.transcriptAccessBasis.length >= 10, {
    path: ["transcriptAccessBasis"],
    message: "Konuşma erişimini açmak için onaylı gizlilik politikasını ve hukuki dayanağı belirtin (en az 10 karakter).",
  });

/**
 * Admin-only privacy settings of a class: transcript access (with its recorded basis) and the
 * retention period. Teachers can't change these for their own classes.
 */
export async function updateClassroomPrivacyAction(
  classroomId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireRole("admin");
  const values = {
    transcriptAccessBasis: String(formData.get("transcriptAccessBasis") ?? ""),
    retentionDays: String(formData.get("retentionDays") ?? ""),
  };
  if (!uuidSchema.safeParse(classroomId).success) return { error: "Sınıf bulunamadı.", values };
  const parsed = privacySchema.safeParse({ ...values, transcriptAccess: formData.get("transcriptAccess") === "on" });
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) (fieldErrors[String(issue.path[0])] ??= []).push(issue.message);
    return { error: "Lütfen formdaki hataları düzeltin.", fieldErrors, values };
  }

  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ transcriptAccess: classroom.transcriptAccess, retentionDays: classroom.retentionDays })
      .from(classroom)
      .where(eq(classroom.id, classroomId))
      .for("update");
    if (!row) return false;
    const next = parsed.data;
    await tx
      .update(classroom)
      .set({
        transcriptAccess: next.transcriptAccess,
        transcriptAccessBasis: next.transcriptAccess ? next.transcriptAccessBasis : null,
        retentionDays: next.retentionDays,
      })
      .where(eq(classroom.id, classroomId));
    if (row.transcriptAccess !== next.transcriptAccess) {
      await recordAudit(tx, {
        actorId: admin.id,
        action: next.transcriptAccess ? "classroom.transcript_access_enabled" : "classroom.transcript_access_disabled",
        targetType: "classroom",
        targetId: classroomId,
      });
    }
    if (row.retentionDays !== next.retentionDays) {
      await recordAudit(tx, {
        actorId: admin.id,
        action: "classroom.retention_changed",
        targetType: "classroom",
        targetId: classroomId,
        details: { from: row.retentionDays, to: next.retentionDays },
      });
    }
    return true;
  });
  if (!result) return { error: "Sınıf bulunamadı.", values };
  refresh();
  return { success: "Gizlilik ayarları kaydedildi." };
}

/** Runs the retention cleanup now (admins). */
export async function runRetentionCleanupAction(_prev: ActionState, _formData: FormData): Promise<ActionState> {
  void _prev;
  void _formData;
  await requireRole("admin");
  const result = await runRetentionCleanup();
  refresh();
  return {
    success: `Temizlik tamamlandı: ${result.learningSessions} konuşma, ${result.studentImages} fotoğraf, ${result.robotMessages} robot mesajı, ${
      result.companionAudio + result.robotAudio
    } ses dosyası silindi.${result.storage.failed ? ` ${result.storage.failed} fotoğraf dosyası silinemedi; bir sonraki temizlikte yeniden denenecek.` : ""}`,
  };
}

/** A student asks for their web robot conversations to be deleted (all classes, or one). */
export async function createDeletionRequestAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const student = await requireRole("student");
  const scope = String(formData.get("scope") ?? "all");
  const classroomId = scope === "all" ? null : uuidSchema.safeParse(scope).success ? scope : undefined;
  if (classroomId === undefined) return { error: "Geçersiz seçim." };
  if (classroomId) {
    // Only a class the student has conversations in (they may have left it since).
    const [owned] = await db
      .select({ id: learningSession.id })
      .from(learningSession)
      .where(and(eq(learningSession.studentId, student.id), eq(learningSession.classroomId, classroomId)))
      .limit(1);
    if (!owned) return { error: "Bu sınıfta kayıtlı konuşman yok." };
  }

  const created = await db.transaction(async (tx) => {
    const [pending] = await tx
      .select({ id: deletionRequest.id })
      .from(deletionRequest)
      .where(and(eq(deletionRequest.studentId, student.id), eq(deletionRequest.status, "pending")))
      .for("update");
    if (pending) return null;
    const [row] = await tx
      .insert(deletionRequest)
      .values({ studentId: student.id, classroomId })
      .returning({ id: deletionRequest.id });
    await recordAudit(tx, {
      actorId: student.id,
      action: "deletion_request.create",
      targetType: "deletion_request",
      targetId: row.id,
      details: { scope: classroomId ? "classroom" : "all" },
    });
    return row;
  });
  if (!created) return { error: "Bekleyen bir silme talebin var. Sonuçlanınca yeni talep oluşturabilirsin." };
  refresh();
  return { success: "Silme talebin alındı. Okul yöneticisi inceleyip sonuçlandıracak." };
}

/**
 * Admin completes a pending deletion request: the student's sessions in scope are deleted with
 * their messages, photos, spoken replies and teacher reviews (cascade). The request keeps only the
 * count. Stored photo objects are deleted right after (and retried by the cleanup if that fails).
 */
export async function completeDeletionRequestAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireRole("admin");
  const id = uuidField(formData, "requestId");
  if (!id) return { error: "Talep bulunamadı." };

  const deleted = await db.transaction(async (tx) => {
    const [request] = await tx
      .select()
      .from(deletionRequest)
      .where(and(eq(deletionRequest.id, id), eq(deletionRequest.status, "pending")))
      .for("update");
    if (!request) return null;
    const inScope = and(
      eq(learningSession.studentId, request.studentId),
      request.classroomId ? eq(learningSession.classroomId, request.classroomId) : undefined,
    );
    // Counted for the audit log; deleted with their messages (the trigger queues the objects).
    const [{ images }] = await tx
      .select({ images: count() })
      .from(studentImage)
      .innerJoin(learningMessage, eq(learningMessage.id, studentImage.messageId))
      .innerJoin(learningSession, eq(learningSession.id, learningMessage.sessionId))
      .where(inScope);
    const sessions = await tx.delete(learningSession).where(inScope).returning({ id: learningSession.id });
    if (!request.classroomId) {
      // Spoken replies not tied to a session (e.g. "didn't hear you") still belong to the student.
      await tx.delete(companionAudio).where(and(eq(companionAudio.ownerId, request.studentId), isNull(companionAudio.sessionId)));
    }
    await tx
      .update(deletionRequest)
      .set({ status: "completed", resolvedAt: new Date(), resolvedById: admin.id, deletedSessions: sessions.length })
      .where(eq(deletionRequest.id, id));
    await recordAudit(tx, {
      actorId: admin.id,
      action: "deletion_request.complete",
      targetType: "deletion_request",
      targetId: id,
      details: { deletedSessions: sessions.length, deletedImages: images },
    });
    return sessions.length;
  });
  if (deleted === null) return { error: "Talep bulunamadı ya da zaten sonuçlandı." };
  await cleanImageStorage();
  refresh();
  return { success: `Talep tamamlandı: ${deleted} konuşma silindi.` };
}

const rejectSchema = z.object({ resolution: paragraph(300, "Gerekçe", 5) });

export async function rejectDeletionRequestAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireRole("admin");
  const id = uuidField(formData, "requestId");
  if (!id) return { error: "Talep bulunamadı." };
  const parsed = rejectSchema.safeParse({ resolution: String(formData.get("resolution") ?? "") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Gerekçe girin." };

  const done = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(deletionRequest)
      .set({ status: "rejected", resolvedAt: new Date(), resolvedById: admin.id, resolution: parsed.data.resolution })
      .where(and(eq(deletionRequest.id, id), eq(deletionRequest.status, "pending")))
      .returning({ id: deletionRequest.id });
    if (!row) return false;
    // The reason stays on the request (visible to the student), not in the audit log.
    await recordAudit(tx, { actorId: admin.id, action: "deletion_request.reject", targetType: "deletion_request", targetId: id });
    return true;
  });
  if (!done) return { error: "Talep bulunamadı ya da zaten sonuçlandı." };
  refresh();
  return { success: "Talep reddedildi; gerekçe öğrenciye gösterilir." };
}
