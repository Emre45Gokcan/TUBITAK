import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { persona, personaVersion } from "@/db/schema";
import { type PersonaAvatar, type PersonaConfig, personaConfigSchema } from "@/lib/persona";
import { findPersonaTemplate } from "@/lib/persona-templates";
import { uuidSchema } from "@/lib/validation";
import { WEB_ROBOT_CONFIG } from "@/server/companion/config";
import { RobotApiError } from "@/server/robot/errors";
import type { TurnConfig } from "@/server/robot/turn";
import type { CurrentUser } from "@/server/session";
import { personaTurnConfig } from "./prompt";

export type ResolvedPersona = { label: string; avatar: PersonaAvatar; turnConfig: TurnConfig };

const NOT_FOUND = () => new RobotApiError(404, "NOT_FOUND", "Persona bulunamadı.");

function fromConfig(stored: unknown): ResolvedPersona {
  const parsed = personaConfigSchema.safeParse(stored);
  if (!parsed.success) throw new RobotApiError(500, "INTERNAL", "Persona ayarları okunamadı.");
  const config: PersonaConfig = parsed.data;
  return { label: config.character.name, avatar: config.character.avatar, turnConfig: personaTurnConfig(config) };
}

/**
 * The persona a teacher preview uses. Refs: "default", "template:<key>", "persona:<id>" (own draft),
 * "version:<id>" (own published version). Another teacher's persona or version is a 404.
 */
export async function resolvePreviewPersona(viewer: CurrentUser, ref: string | undefined): Promise<ResolvedPersona> {
  if (!ref || ref === "default") {
    return { label: "Varsayılan çalışma robotu", avatar: "classic", turnConfig: WEB_ROBOT_CONFIG };
  }
  const [kind, id = ""] = ref.split(":", 2);

  if (kind === "template") {
    const template = findPersonaTemplate(id);
    if (!template) throw NOT_FOUND();
    return fromConfig(template.config);
  }
  if (kind !== "persona" && kind !== "version") {
    throw new RobotApiError(400, "INVALID_INPUT", "Geçersiz persona seçimi.");
  }
  if (!uuidSchema.safeParse(id).success) throw NOT_FOUND();

  if (kind === "persona") {
    const [row] = await db
      .select({ draft: persona.draft })
      .from(persona)
      .where(and(eq(persona.id, id), eq(persona.ownerId, viewer.id)));
    if (!row) throw NOT_FOUND();
    return fromConfig(row.draft);
  }
  const [row] = await db
    .select({ config: personaVersion.config })
    .from(personaVersion)
    .innerJoin(persona, eq(persona.id, personaVersion.personaId))
    .where(and(eq(personaVersion.id, id), eq(persona.ownerId, viewer.id)));
  if (!row) throw NOT_FOUND();
  return fromConfig(row.config);
}
