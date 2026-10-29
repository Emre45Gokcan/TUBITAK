import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { classroom, enrollment, robot, user } from "@/db/schema";
import type { UserRole, UserStatus } from "@/lib/roles";
import { generateJoinCode } from "@/lib/join-code";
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
