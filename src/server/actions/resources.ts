"use server";

import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { assignment, assignmentResource, classroom, learningResource } from "@/db/schema";
import type { ActionState } from "@/lib/action-state";
import { RESOURCE_LIMITS, SOURCES_MODES, type SourcesMode } from "@/lib/resources";
import { uuidSchema } from "@/lib/validation";
import { recordAudit } from "@/server/audit";
import { resourceTitleSchema } from "@/server/resources/api";
import { requireRole } from "@/server/session";

const NOT_FOUND = "Kaynak bulunamadı.";
const ASSIGNMENT_NOT_FOUND = "Ödev bulunamadı.";

function uuidField(formData: FormData, name: string): string | null {
  const parsed = uuidSchema.safeParse(formData.get(name));
  return parsed.success ? parsed.data : null;
}

/** Classes the teacher owns: every resource query and change is limited to these. */
const ownClassrooms = (teacherId: string) => db.select({ id: classroom.id }).from(classroom).where(eq(classroom.teacherId, teacherId));

/** The title students see next to cited excerpts. Not part of the search index, so no re-indexing. */
export async function renameResourceAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const id = uuidField(formData, "resourceId");
  if (!id) return { error: NOT_FOUND };
  const title = resourceTitleSchema.safeParse(formData.get("title") ?? "");
  if (!title.success || !title.data) return { error: title.success ? "Bir başlık yazın." : title.error.issues[0]?.message };

  const changed = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(learningResource)
      .set({ title: title.data })
      .where(and(eq(learningResource.id, id), inArray(learningResource.classroomId, ownClassrooms(teacher.id))))
      .returning({ id: learningResource.id, classroomId: learningResource.classroomId });
    if (!row) return false;
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "resource.rename",
      targetType: "learning_resource",
      targetId: id,
      details: { classroomId: row.classroomId },
    });
    return true;
  });
  if (!changed) return { error: NOT_FOUND };
  refresh();
  return { success: "Başlık kaydedildi." };
}

/** Archived resources are never retrieved; their assignment selections are kept for a later restore. */
export async function setResourceArchivedAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const id = uuidField(formData, "resourceId");
  if (!id) return { error: NOT_FOUND };
  const archive = formData.get("archived") === "true";

  const changed = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(learningResource)
      .set({ archivedAt: archive ? new Date() : null })
      .where(
        and(
          eq(learningResource.id, id),
          inArray(learningResource.classroomId, ownClassrooms(teacher.id)),
          archive ? isNull(learningResource.archivedAt) : isNotNull(learningResource.archivedAt),
        ),
      )
      .returning({ id: learningResource.id, classroomId: learningResource.classroomId });
    if (!row) return false;
    await recordAudit(tx, {
      actorId: teacher.id,
      action: archive ? "resource.archive" : "resource.restore",
      targetType: "learning_resource",
      targetId: id,
      details: { classroomId: row.classroomId },
    });
    return true;
  });
  if (!changed) return { error: NOT_FOUND };
  refresh();
  return {
    success: archive ? "Kaynak arşivlendi; robot artık bu kaynaktan parça almaz." : "Kaynak arşivden çıkarıldı; seçili ödevlerde yeniden kullanılır.",
  };
}

/**
 * Deletes a resource: its chunks, its assignment selections and the excerpts shown under earlier
 * replies go with it (cascade), and a database trigger queues the stored file for deletion.
 */
export async function deleteResourceAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const id = uuidField(formData, "resourceId");
  if (!id) return { error: NOT_FOUND };

  const deleted = await db.transaction(async (tx) => {
    const [row] = await tx
      .delete(learningResource)
      .where(and(eq(learningResource.id, id), inArray(learningResource.classroomId, ownClassrooms(teacher.id))))
      .returning({ id: learningResource.id, classroomId: learningResource.classroomId, chunks: learningResource.chunkCount });
    if (!row) return null;
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "resource.delete",
      targetType: "learning_resource",
      targetId: id,
      details: { classroomId: row.classroomId, chunks: row.chunks },
    });
    return row.classroomId;
  });
  if (!deleted) return { error: NOT_FOUND };
  redirect(`/ogretmen/siniflar/${deleted}/kaynaklar`);
}

/**
 * Which of the class's resources this assignment's persona may use, and how (off / prefer / only).
 * Like every saved assignment change it bumps the revision, so students' next turn starts a new
 * session under the new settings. Resources of another class can't be linked (checked here and
 * by the database's composite foreign key).
 */
export async function updateAssignmentSourcesAction(
  assignmentId: string,
  revision: number,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  if (!uuidSchema.safeParse(assignmentId).success) return { error: ASSIGNMENT_NOT_FOUND };
  const mode = String(formData.get("sourcesMode") ?? "");
  if (!(SOURCES_MODES as readonly string[]).includes(mode)) return { error: "Geçersiz kaynak ayarı." };
  const requested = [...new Set(formData.getAll("resourceId").map(String))];
  if (requested.some((id) => !uuidSchema.safeParse(id).success)) return { error: NOT_FOUND };
  if (requested.length > RESOURCE_LIMITS.maxPerAssignment) {
    return { error: `Bir ödevde en fazla ${RESOURCE_LIMITS.maxPerAssignment} kaynak seçilebilir.` };
  }
  if (mode !== "off" && !requested.length) return { error: "En az bir kaynak seçin ya da kaynak kullanımını kapatın." };

  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: assignment.id, classroomId: assignment.classroomId, revision: assignment.revision, archivedAt: assignment.archivedAt, sourcesMode: assignment.sourcesMode })
      .from(assignment)
      .where(and(eq(assignment.id, assignmentId), inArray(assignment.classroomId, ownClassrooms(teacher.id))))
      .for("update");
    if (!row) return { error: ASSIGNMENT_NOT_FOUND };
    if (row.archivedAt) return { error: "Arşivlenmiş bir ödev değiştirilemez. Önce arşivden çıkarın." };
    if (row.revision !== revision) {
      return { error: "Bu ödev siz düzenlerken başka bir yerde değiştirildi. Sayfayı yenileyip tekrar deneyin." };
    }
    const valid = requested.length
      ? await tx
          .select({ id: learningResource.id })
          .from(learningResource)
          .where(and(inArray(learningResource.id, requested), eq(learningResource.classroomId, row.classroomId)))
      : [];
    if (valid.length !== requested.length) return { error: "Yalnızca bu sınıfın kaynakları seçilebilir." };

    const current = await tx
      .select({ id: assignmentResource.resourceId })
      .from(assignmentResource)
      .where(eq(assignmentResource.assignmentId, row.id));
    const before = new Set(current.map((r) => r.id));
    const resourcesChanged = before.size !== requested.length || requested.some((id) => !before.has(id));
    const modeChanged = row.sourcesMode !== mode;
    if (!resourcesChanged && !modeChanged) return { ok: true as const };

    const fields = [...(modeChanged ? ["sourcesMode"] : []), ...(resourcesChanged ? ["resources"] : [])];
    await tx
      .update(assignment)
      .set({ sourcesMode: mode as SourcesMode, revision: row.revision + 1 })
      .where(eq(assignment.id, row.id));
    if (resourcesChanged) {
      await tx.delete(assignmentResource).where(eq(assignmentResource.assignmentId, row.id));
      if (requested.length) {
        await tx
          .insert(assignmentResource)
          .values(requested.map((resourceId) => ({ assignmentId: row.id, resourceId, classroomId: row.classroomId })));
      }
    }
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "assignment.update",
      targetType: "assignment",
      targetId: row.id,
      details: { fields, revision: row.revision + 1, sourcesMode: mode, resourceIds: requested },
    });
    return { ok: true as const };
  });
  if ("error" in result) return { error: result.error };
  refresh();
  return { success: "Kaynak ayarları kaydedildi. Öğrencilerin bir sonraki mesajı yeni ayarlarla yeni bir konuşma başlatır." };
}
