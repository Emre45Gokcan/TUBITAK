import "server-only";
import { and, desc, eq, isNull, max, sql } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db } from "@/db";
import { auditEvent, persona, personaVersion } from "@/db/schema";
import type { PersonaAvatar } from "@/lib/persona";
import { PERSONA_TEMPLATES } from "@/lib/persona-templates";
import { uuidSchema } from "@/lib/validation";
import { type CurrentUser, requireRole } from "@/server/session";

export type PersonaStatus = "draft" | "published" | "archived";

const latestVersions = db
  .select({ personaId: personaVersion.personaId, latest: max(personaVersion.version).as("latest") })
  .from(personaVersion)
  .groupBy(personaVersion.personaId)
  .as("latest_versions");

function statusOf(row: { archivedAt: Date | null; latestVersion: number | null }): PersonaStatus {
  if (row.archivedAt) return "archived";
  return row.latestVersion ? "published" : "draft";
}

/** The teacher's own personas, newest first. */
export async function listMyPersonas() {
  const teacher = await requireRole("teacher");
  const rows = await db
    .select({
      id: persona.id,
      name: persona.name,
      draft: persona.draft,
      revision: persona.revision,
      publishedRevision: persona.publishedRevision,
      archivedAt: persona.archivedAt,
      updatedAt: persona.updatedAt,
      latestVersion: latestVersions.latest,
    })
    .from(persona)
    .leftJoin(latestVersions, eq(latestVersions.personaId, persona.id))
    .where(eq(persona.ownerId, teacher.id))
    .orderBy(sql`${persona.archivedAt} is not null`, desc(persona.updatedAt));
  return rows.map((row) => ({
    ...row,
    status: statusOf(row),
    unpublishedChanges: row.publishedRevision !== null && row.publishedRevision !== row.revision,
  }));
}

/** One of the teacher's own personas with its versions and change log. 404 for anyone else's. */
export async function getMyPersona(id: string) {
  const teacher = await requireRole("teacher");
  if (!uuidSchema.safeParse(id).success) notFound();

  const [row] = await db
    .select()
    .from(persona)
    .where(and(eq(persona.id, id), eq(persona.ownerId, teacher.id)));
  if (!row) notFound();

  const [versions, events] = await Promise.all([
    db
      .select({ id: personaVersion.id, version: personaVersion.version, config: personaVersion.config, createdAt: personaVersion.createdAt })
      .from(personaVersion)
      .where(eq(personaVersion.personaId, row.id))
      .orderBy(desc(personaVersion.version)),
    db
      .select({ id: auditEvent.id, action: auditEvent.action, details: auditEvent.details, createdAt: auditEvent.createdAt })
      .from(auditEvent)
      .where(and(eq(auditEvent.targetType, "persona"), eq(auditEvent.targetId, row.id)))
      .orderBy(desc(auditEvent.createdAt))
      .limit(50),
  ]);

  return {
    persona: row,
    status: statusOf({ archivedAt: row.archivedAt, latestVersion: versions[0]?.version ?? null }),
    unpublishedChanges: row.publishedRevision !== row.revision,
    versions,
    events,
  };
}

export type PreviewOption = {
  ref: string;
  label: string;
  group: "default" | "template" | "mine";
  avatar: PersonaAvatar;
};

/**
 * What a teacher can preview: the default study robot, the six ready-made personas, and the
 * teacher's own active personas (draft and every published version). Admins get the first two.
 */
export async function listPreviewOptions(viewer: CurrentUser): Promise<PreviewOption[]> {
  const options: PreviewOption[] = [
    { ref: "default", label: "Varsayılan çalışma robotu (öğrencilerin şu an gördüğü)", group: "default", avatar: "classic" },
    ...PERSONA_TEMPLATES.map((t) => ({
      ref: `template:${t.key}`,
      label: t.config.character.name,
      group: "template" as const,
      avatar: t.config.character.avatar,
    })),
  ];
  if (viewer.role !== "teacher") return options;

  const mine = await db
    .select({ id: persona.id, name: persona.name, draft: persona.draft })
    .from(persona)
    .where(and(eq(persona.ownerId, viewer.id), isNull(persona.archivedAt)))
    .orderBy(desc(persona.updatedAt));
  const versions = mine.length
    ? await db
        .select({ id: personaVersion.id, personaId: personaVersion.personaId, version: personaVersion.version, config: personaVersion.config })
        .from(personaVersion)
        .innerJoin(persona, eq(persona.id, personaVersion.personaId))
        .where(and(eq(persona.ownerId, viewer.id), isNull(persona.archivedAt)))
        .orderBy(desc(personaVersion.version))
    : [];

  for (const p of mine) {
    options.push({ ref: `persona:${p.id}`, label: `${p.name} (taslak)`, group: "mine", avatar: p.draft.character.avatar });
    versions
      .filter((v) => v.personaId === p.id)
      .forEach((v, index) =>
        options.push({
          ref: `version:${v.id}`,
          label: `${v.config.character.name} (sürüm ${v.version}${index === 0 ? ", yayımlanan" : ""})`,
          group: "mine",
          avatar: v.config.character.avatar,
        }),
      );
  }
  return options;
}
