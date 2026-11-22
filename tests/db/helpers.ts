import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { classroom, enrollment, learningMessage, learningSession, persona, personaVersion, platformSetting, robot, user } from "@/db/schema";
import type { PlatformFeature } from "@/lib/platform-features";
import type { UserRole, UserStatus } from "@/lib/roles";
import { generateJoinCode } from "@/lib/join-code";
import { findPersonaTemplate } from "@/lib/persona-templates";
import { toneWav } from "@/lib/wav";
import { generateDeviceId, generateDeviceToken } from "@/server/robot/credentials";
import type { CurrentUser } from "@/server/session";
import { APP_TABLES } from "../test-database";

export async function resetDatabase() {
  await db.execute(sql.raw(`truncate ${APP_TABLES.map((t) => `"${t}"`).join(", ")} restart identity cascade`));
}

let counter = 0;

/** Synthetic users only: names and addresses are made up. */
export async function createUser(role: UserRole, status: UserStatus = "active"): Promise<CurrentUser> {
  counter++;
  const row = {
    id: randomUUID(),
    name: `Sentetik ${role} ${counter}`,
    email: `sentetik-${role}-${counter}-${randomUUID().slice(0, 6)}@example.com`,
    emailVerified: true,
    role,
    status,
  };
  await db.insert(user).values(row);
  return { id: row.id, name: row.name, email: row.email, role, status };
}

export async function createClassroom(
  teacher: CurrentUser,
  options: { aiEnabled?: boolean; archived?: boolean } = {},
) {
  const [row] = await db
    .insert(classroom)
    .values({
      teacherId: teacher.id,
      name: `Sentetik sınıf ${++counter}`,
      joinCode: generateJoinCode(),
      aiEnabled: options.aiEnabled ?? false,
      archivedAt: options.archived ? new Date() : null,
    })
    .returning();
  return row;
}

export async function enroll(classroomId: string, student: CurrentUser) {
  await db.insert(enrollment).values({ classroomId, studentId: student.id });
}

export async function createRobot(options: { memoryEnabled?: boolean; deactivated?: boolean } = {}) {
  const { token, hash, hint } = generateDeviceToken();
  const [row] = await db
    .insert(robot)
    .values({
      name: `Sentetik robot ${++counter}`,
      deviceId: generateDeviceId(),
      tokenHash: hash,
      tokenHint: hint,
      memoryEnabled: options.memoryEnabled ?? true,
      deactivatedAt: options.deactivated ? new Date() : null,
    })
    .returning();
  return { robot: row, token };
}

/**
 * Sets an admin platform switch directly (features are on until switched off). The table is reset
 * between tests, so nothing needs undoing.
 */
export async function setPlatformFeature(feature: PlatformFeature, enabled: boolean) {
  const [key, patch] = feature === "agentic" ? ["agentic", { enabled }] : ["features", { [feature]: enabled }];
  await db
    .insert(platformSetting)
    .values({ key, value: patch })
    .onConflictDoUpdate({ target: platformSetting.key, set: { value: sql`${platformSetting.value} || excluded.value` } });
}

export async function count(table: string): Promise<number> {
  const result = await db.execute<{ n: string }>(sql.raw(`select count(*)::text as n from "${table}"`));
  return Number(result.rows[0].n);
}

export function wavFile(seconds: number, sampleRate = 16000) {
  return new File([new Uint8Array(toneWav(seconds, sampleRate))], "recording.wav", { type: "audio/wav" });
}

const ORIGIN = "http://localhost";

/** A same-origin browser request to /api/companion/talk. */
export function talkRequest(fields: Record<string, string | File>, headers: Record<string, string> = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return new Request(`${ORIGIN}/api/companion/talk`, {
    method: "POST",
    body: form,
    headers: { origin: ORIGIN, "sec-fetch-site": "same-origin", ...headers },
  });
}

export function getRequest(path: string, headers: Record<string, string> = {}) {
  return new Request(`${ORIGIN}${path}`, { headers: { "sec-fetch-site": "same-origin", ...headers } });
}

export const params = <T extends Record<string, string>>(value: T) => ({ params: Promise.resolve(value) });

/** A teacher's persona with `versions` published versions ("<name> v1", "<name> v2", …). */
export async function createPublishedPersona(owner: CurrentUser, options: { template?: string; versions?: number } = {}) {
  const template = findPersonaTemplate(options.template ?? "adim-adim-mentor")!;
  const [row] = await db
    .insert(persona)
    .values({ ownerId: owner.id, name: template.config.character.name, draft: template.config, publishedRevision: 1 })
    .returning({ id: persona.id });
  const versionIds: string[] = [];
  for (let version = 1; version <= (options.versions ?? 1); version++) {
    const config = { ...template.config, character: { ...template.config.character, name: `${template.config.character.name} v${version}` } };
    const [created] = await db
      .insert(personaVersion)
      .values({ personaId: row.id, version, config, createdById: owner.id })
      .returning({ id: personaVersion.id });
    versionIds.push(created.id);
  }
  return { personaId: row.id, versionIds };
}

/** Server Actions end with redirect(); this returns where they redirected to. */
export async function redirectedTo(run: Promise<unknown>): Promise<string> {
  try {
    await run;
  } catch (error) {
    const digest = (error as { digest?: string }).digest ?? "";
    if (digest.startsWith("NEXT_REDIRECT")) return digest.split(";")[2];
    throw error;
  }
  throw new Error("expected a redirect");
}

/** A synthetic conversation with exact timestamps (for dashboard and retention tests). */
export async function seedConversation(options: {
  student: CurrentUser;
  classroomId: string;
  assignment?: { id: string; personaVersionId: string; revision?: number };
  messages: Array<{ role: "user" | "assistant"; at: Date; inputMode?: "text" | "voice"; content?: string }>;
}) {
  const times = options.messages.map((m) => m.at.getTime());
  const [session] = await db
    .insert(learningSession)
    .values({
      studentId: options.student.id,
      classroomId: options.classroomId,
      assignmentId: options.assignment?.id ?? null,
      personaVersionId: options.assignment?.personaVersionId ?? null,
      assignmentRevision: options.assignment ? (options.assignment.revision ?? 1) : null,
      createdAt: new Date(Math.min(...times)),
      lastMessageAt: new Date(Math.max(...times)),
    })
    .returning({ id: learningSession.id });
  const messages = await db
    .insert(learningMessage)
    .values(
      options.messages.map((m) => ({
        sessionId: session.id,
        role: m.role,
        content: m.content ?? (m.role === "user" ? "Sentetik öğrenci mesajı" : "Sentetik robot yanıtı"),
        inputMode: m.role === "user" ? (m.inputMode ?? "text") : null,
        createdAt: m.at,
      })),
    )
    .returning({ id: learningMessage.id, role: learningMessage.role });
  return { sessionId: session.id, messages };
}

export const daysAgo = (days: number, from = new Date()) => new Date(from.getTime() - days * 24 * 60 * 60 * 1000);
