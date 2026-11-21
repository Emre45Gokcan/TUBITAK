"use server";

import { and, count, eq, isNotNull, isNull, max } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { persona, personaVersion } from "@/db/schema";
import type { ActionState } from "@/lib/action-state";
import {
  MAX_PERSONAS_PER_TEACHER,
  changedPersonaFields,
  personaConfigFromForm,
  personaConfigSchema,
  personaFieldErrors,
  personaFormValues,
} from "@/lib/persona";
import { findPersonaTemplate } from "@/lib/persona-templates";
import { uuidSchema } from "@/lib/validation";
import { recordAudit } from "@/server/audit";
import { requireRole } from "@/server/session";

const NOT_FOUND = "Persona bulunamadı.";
const ARCHIVED = "Arşivlenmiş bir persona değiştirilemez. Önce arşivden çıkarın.";

function personaId(formData: FormData): string | null {
  const parsed = uuidSchema.safeParse(formData.get("personaId"));
  return parsed.success ? parsed.data : null;
}

/** The teacher's own personas only: everyone else's ids look like they don't exist. */
const owned = (id: string, ownerId: string) => and(eq(persona.id, id), eq(persona.ownerId, ownerId));

async function underLimit(ownerId: string) {
  const [{ total }] = await db.select({ total: count() }).from(persona).where(eq(persona.ownerId, ownerId));
  return total < MAX_PERSONAS_PER_TEACHER;
}

/** New draft persona from the editor (blank or prefilled from a template). */
export async function createPersonaAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const values = personaFormValues(formData);
  const parsed = personaConfigFromForm(formData);
  if (!parsed.success) {
    return { error: "Lütfen formdaki hataları düzeltin.", fieldErrors: personaFieldErrors(parsed.error), values };
  }
  if (!(await underLimit(teacher.id))) {
    return { error: `En fazla ${MAX_PERSONAS_PER_TEACHER} persona oluşturabilirsiniz. Kullanmadıklarınızı arşivleyin.`, values };
  }
  const template = findPersonaTemplate(String(formData.get("template") ?? ""));
  const copiedFrom = template ? `template:${template.key}` : null;

  const id = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(persona)
      .values({ ownerId: teacher.id, name: parsed.data.character.name, draft: parsed.data, copiedFrom })
      .returning({ id: persona.id });
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "persona.create",
      targetType: "persona",
      targetId: row.id,
      details: { copiedFrom },
    });
    return row.id;
  });
  redirect(`/ogretmen/personalar/${id}`);
}

/**
 * Saves the draft. Published versions are untouched; publishing creates the next version.
 * `revision` comes from the page the teacher edited, so a save from a stale tab is refused.
 */
export async function updatePersonaAction(
  id: string,
  revision: number,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const values = personaFormValues(formData);
  if (!uuidSchema.safeParse(id).success) return { error: NOT_FOUND, values };
  const parsed = personaConfigFromForm(formData);
  if (!parsed.success) {
    return { error: "Lütfen formdaki hataları düzeltin.", fieldErrors: personaFieldErrors(parsed.error), values };
  }

  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ draft: persona.draft, revision: persona.revision, archivedAt: persona.archivedAt })
      .from(persona)
      .where(owned(id, teacher.id))
      .for("update");
    if (!row) return { error: NOT_FOUND };
    if (row.archivedAt) return { error: ARCHIVED };
    if (row.revision !== revision) {
      return { error: "Bu persona siz düzenlerken başka bir yerde değiştirildi. Sayfayı yenileyip tekrar deneyin." };
    }
    const fields = changedPersonaFields(row.draft, parsed.data);
    if (fields.length === 0) return { ok: true as const };
    await tx
      .update(persona)
      .set({ name: parsed.data.character.name, draft: parsed.data, revision: row.revision + 1 })
      .where(eq(persona.id, id));
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "persona.update",
      targetType: "persona",
      targetId: id,
      details: { fields, revision: row.revision + 1 },
    });
    return { ok: true as const };
  });
  if ("error" in result) return { error: result.error, values };
  redirect(`/ogretmen/personalar/${id}`);
}

/** Freezes the current draft as the next immutable version. */
export async function publishPersonaAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const id = personaId(formData);
  if (!id) return { error: NOT_FOUND };

  const result = await db.transaction(async (tx) => {
    // Row lock: two publishes at once can't both become the same version number.
    const [row] = await tx
      .select({
        draft: persona.draft,
        revision: persona.revision,
        publishedRevision: persona.publishedRevision,
        archivedAt: persona.archivedAt,
      })
      .from(persona)
      .where(owned(id, teacher.id))
      .for("update");
    if (!row) return { error: NOT_FOUND };
    if (row.archivedAt) return { error: ARCHIVED };
    if (row.publishedRevision === row.revision) return { error: "Yayımlanmamış bir değişiklik yok." };
    const config = personaConfigSchema.safeParse(row.draft);
    if (!config.success) return { error: "Taslak geçersiz. Düzenleyip kaydedin, sonra yayımlayın." };

    const [{ latest }] = await tx
      .select({ latest: max(personaVersion.version) })
      .from(personaVersion)
      .where(eq(personaVersion.personaId, id));
    const version = (latest ?? 0) + 1;
    const [created] = await tx
      .insert(personaVersion)
      .values({ personaId: id, version, config: config.data, createdById: teacher.id })
      .returning({ id: personaVersion.id });
    await tx.update(persona).set({ publishedRevision: row.revision }).where(eq(persona.id, id));
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "persona.publish",
      targetType: "persona",
      targetId: id,
      details: { version, versionId: created.id, revision: row.revision },
    });
    return { version };
  });
  if ("error" in result) return { error: result.error };
  refresh();
  return { success: `Sürüm ${result.version} yayımlandı. Önceki sürümler değişmeden saklanır.` };
}

/** Copies one of the teacher's own personas (its current draft) into a new draft persona. */
export async function duplicatePersonaAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const id = personaId(formData);
  if (!id) return { error: NOT_FOUND };
  const [source] = await db.select({ draft: persona.draft }).from(persona).where(owned(id, teacher.id));
  if (!source) return { error: NOT_FOUND };
  if (!(await underLimit(teacher.id))) {
    return { error: `En fazla ${MAX_PERSONAS_PER_TEACHER} persona oluşturabilirsiniz. Kullanmadıklarınızı arşivleyin.` };
  }

  const name = `${source.draft.character.name.slice(0, 52)} (kopya)`;
  const draft = { ...source.draft, character: { ...source.draft.character, name } };
  const copiedFrom = `persona:${id}`;
  const newId = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(persona)
      .values({ ownerId: teacher.id, name, draft, copiedFrom })
      .returning({ id: persona.id });
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "persona.create",
      targetType: "persona",
      targetId: row.id,
      details: { copiedFrom },
    });
    return row.id;
  });
  redirect(`/ogretmen/personalar/${newId}`);
}

export async function setPersonaArchivedAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const id = personaId(formData);
  if (!id) return { error: NOT_FOUND };
  const archive = formData.get("archived") === "true";

  const changed = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(persona)
      .set({ archivedAt: archive ? new Date() : null })
      .where(and(owned(id, teacher.id), archive ? isNull(persona.archivedAt) : isNotNull(persona.archivedAt)))
      .returning({ id: persona.id });
    if (!row) return false;
    await recordAudit(tx, {
      actorId: teacher.id,
      action: archive ? "persona.archive" : "persona.restore",
      targetType: "persona",
      targetId: id,
    });
    return true;
  });
  if (!changed) return { error: NOT_FOUND };
  refresh();
  return {
    success: archive
      ? "Persona arşivlendi. Yayımlanmış sürümleri silinmez."
      : "Persona arşivden çıkarıldı.",
  };
}
