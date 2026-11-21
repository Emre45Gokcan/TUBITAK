"use server";

import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { assignment, classroom, persona, personaVersion } from "@/db/schema";
import { type ActionState, formValues, validationError } from "@/lib/action-state";
import { ASSIGNMENT_FORM_FIELDS, assignmentFormSchema, changedAssignmentFields } from "@/lib/assignment";
import { uuidSchema } from "@/lib/validation";
import { recordAudit } from "@/server/audit";
import { requireRole } from "@/server/session";

const NOT_FOUND = "Ödev bulunamadı.";
const ARCHIVED = "Arşivlenmiş bir ödev değiştirilemez. Önce arşivden çıkarın.";
const VERSION_ERROR = "Kendi personalarınızdan yayımlanmış bir sürüm seçin.";

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Classes the teacher owns: every assignment query and mutation is limited to these. */
const ownClassrooms = (teacherId: string) =>
  db.select({ id: classroom.id }).from(classroom).where(eq(classroom.teacherId, teacherId));

/** A published version of one of the teacher's own personas, or undefined. */
async function ownedVersion(executor: Executor, versionId: string, teacherId: string) {
  const [row] = await executor
    .select({ id: personaVersion.id, personaArchivedAt: persona.archivedAt })
    .from(personaVersion)
    .innerJoin(persona, eq(persona.id, personaVersion.personaId))
    .where(and(eq(personaVersion.id, versionId), eq(persona.ownerId, teacherId)));
  return row;
}

function assignmentId(formData: FormData): string | null {
  const parsed = uuidSchema.safeParse(formData.get("assignmentId"));
  return parsed.success ? parsed.data : null;
}

/** New draft assignment in one of the teacher's (non-archived) classes. */
export async function createAssignmentAction(
  classroomId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const values = formValues(formData, [...ASSIGNMENT_FORM_FIELDS]);
  if (!uuidSchema.safeParse(classroomId).success) return { error: "Sınıf bulunamadı.", values };
  const parsed = assignmentFormSchema.safeParse(values);
  if (!parsed.success) return validationError(parsed.error, values);

  const [room] = await db
    .select({ id: classroom.id })
    .from(classroom)
    .where(and(eq(classroom.id, classroomId), eq(classroom.teacherId, teacher.id), isNull(classroom.archivedAt)));
  if (!room) return { error: "Sınıf bulunamadı veya arşivlenmiş.", values };
  const version = await ownedVersion(db, parsed.data.personaVersionId, teacher.id);
  if (!version || version.personaArchivedAt) {
    return { error: VERSION_ERROR, fieldErrors: { personaVersionId: [VERSION_ERROR] }, values };
  }

  const id = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(assignment)
      .values({ ...parsed.data, classroomId: room.id, createdById: teacher.id })
      .returning({ id: assignment.id });
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "assignment.create",
      targetType: "assignment",
      targetId: row.id,
      details: {
        classroomId: room.id,
        personaVersionId: parsed.data.personaVersionId,
        policy: parsed.data.policy,
        imagesEnabled: parsed.data.imagesEnabled,
        personalization: parsed.data.personalization,
      },
    });
    return row.id;
  });
  redirect(`/ogretmen/siniflar/${room.id}/odevler/${id}`);
}

/**
 * Saves the assignment. Changing the persona version is the teacher's explicit choice here; a new
 * persona version is never picked up on its own. Each save bumps `revision`, so students' next
 * turn starts a new session under the new settings; old sessions keep the version they used.
 */
export async function updateAssignmentAction(
  id: string,
  revision: number,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const values = formValues(formData, [...ASSIGNMENT_FORM_FIELDS]);
  if (!uuidSchema.safeParse(id).success) return { error: NOT_FOUND, values };
  const parsed = assignmentFormSchema.safeParse(values);
  if (!parsed.success) return validationError(parsed.error, values);

  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(assignment)
      .where(and(eq(assignment.id, id), inArray(assignment.classroomId, ownClassrooms(teacher.id))))
      .for("update");
    if (!row) return { error: NOT_FOUND };
    if (row.archivedAt) return { error: ARCHIVED };
    if (row.revision !== revision) {
      return { error: "Bu ödev siz düzenlerken başka bir yerde değiştirildi. Sayfayı yenileyip tekrar deneyin." };
    }
    const personaChanged = row.personaVersionId !== parsed.data.personaVersionId;
    if (personaChanged) {
      const version = await ownedVersion(tx, parsed.data.personaVersionId, teacher.id);
      if (!version || version.personaArchivedAt) return { error: VERSION_ERROR, fieldErrors: { personaVersionId: [VERSION_ERROR] } };
    }
    const fields = changedAssignmentFields(row, parsed.data);
    if (fields.length === 0) return { classroomId: row.classroomId };

    const policyChanged = fields.some((f) => f === "hintLimit" || f === "answerPolicy" || f === "responseLength");
    await tx
      .update(assignment)
      .set({ ...parsed.data, revision: row.revision + 1 })
      .where(eq(assignment.id, id));
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "assignment.update",
      targetType: "assignment",
      targetId: id,
      details: {
        fields,
        revision: row.revision + 1,
        ...(personaChanged ? { personaVersion: { from: row.personaVersionId, to: parsed.data.personaVersionId } } : {}),
        ...(policyChanged ? { policy: parsed.data.policy } : {}),
        ...(fields.includes("imagesEnabled") ? { imagesEnabled: parsed.data.imagesEnabled } : {}),
        ...(fields.includes("personalization") ? { personalization: parsed.data.personalization } : {}),
      },
    });
    return { classroomId: row.classroomId };
  });
  if ("error" in result) return { ...result, values };
  redirect(`/ogretmen/siniflar/${result.classroomId}/odevler/${id}`);
}

/** Makes a draft visible to the class's students. */
export async function publishAssignmentAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const id = assignmentId(formData);
  if (!id) return { error: NOT_FOUND };
  const openClassrooms = db
    .select({ id: classroom.id })
    .from(classroom)
    .where(and(eq(classroom.teacherId, teacher.id), isNull(classroom.archivedAt)));

  const published = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(assignment)
      .set({ publishedAt: new Date() })
      .where(
        and(
          eq(assignment.id, id),
          isNull(assignment.publishedAt),
          isNull(assignment.archivedAt),
          inArray(assignment.classroomId, openClassrooms),
        ),
      )
      .returning({ id: assignment.id, revision: assignment.revision });
    if (!row) return false;
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "assignment.publish",
      targetType: "assignment",
      targetId: id,
      details: { revision: row.revision },
    });
    return true;
  });
  if (!published) return { error: "Ödev yayımlanamadı: bulunamadı, zaten yayımlanmış ya da arşivlenmiş." };
  refresh();
  return { success: "Ödev yayımlandı. Sınıftaki öğrenciler artık görebilir." };
}

/** Archived assignments disappear for students; their sessions are kept. */
export async function setAssignmentArchivedAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const id = assignmentId(formData);
  if (!id) return { error: NOT_FOUND };
  const archive = formData.get("archived") === "true";

  const changed = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(assignment)
      .set({ archivedAt: archive ? new Date() : null })
      .where(
        and(
          eq(assignment.id, id),
          inArray(assignment.classroomId, ownClassrooms(teacher.id)),
          archive ? isNull(assignment.archivedAt) : isNotNull(assignment.archivedAt),
        ),
      )
      .returning({ id: assignment.id });
    if (!row) return false;
    await recordAudit(tx, {
      actorId: teacher.id,
      action: archive ? "assignment.archive" : "assignment.restore",
      targetType: "assignment",
      targetId: id,
    });
    return true;
  });
  if (!changed) return { error: NOT_FOUND };
  refresh();
  return { success: archive ? "Ödev arşivlendi; öğrenciler artık görmez." : "Ödev arşivden çıkarıldı." };
}
