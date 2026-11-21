import { readFileSync } from "node:fs";
import path from "node:path";
import { type Page, expect } from "@playwright/test";
import { Pool } from "pg";
import { generateJoinCode } from "../../src/lib/join-code";
import { E2E_DATABASE_URL, assertThrowawayDatabase } from "../test-database";

/** Local, git-ignored: fixture ids, the synthetic robot token and signed-in browser states. */
export const STATE_DIR = path.resolve("tests/e2e/.state");
export const fixturePath = path.join(STATE_DIR, "fixture.json");
export const E2E_PASSWORD = "e2e-sentetik-sifre-2026";

type Person = { id: string; email: string; name: string };
export type Fixture = {
  users: Record<"teacher" | "otherTeacher" | "studentA" | "studentB" | "outsider" | "admin" | "researcher", Person>;
  classrooms: Record<"math" | "physics" | "otherClass", string>;
  robot: { deviceId: string; token: string };
  /** Teacher's published persona (version 1) seeded for the assignment tests. */
  assignmentPersona: { id: string; versionId: string; name: string };
};
export type UserKey = keyof Fixture["users"];

export function fixture(): Fixture {
  return JSON.parse(readFileSync(fixturePath, "utf8")) as Fixture;
}

export const storageState = (user: UserKey) => path.join(STATE_DIR, `${user}.json`);

export async function signIn(page: Page, email: string) {
  await page.goto("/giris");
  await page.getByLabel("E-posta").fill(email);
  await page.getByLabel("Şifre").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Giriş yap" }).click();
  await expect(page).not.toHaveURL(/\/giris/);
}

let pool: Pool | undefined;
function e2ePool() {
  pool ??= new Pool({ connectionString: assertThrowawayDatabase(E2E_DATABASE_URL), max: 1 });
  return pool;
}

export async function countRows(
  table:
    | "learning_session"
    | "learning_message"
    | "robot_message"
    | "companion_audio"
    | "persona"
    | "persona_version"
    | "assignment"
    | "student_image"
    | "assessment_record"
    | "personalization_decision",
) {
  const { rows } = await e2ePool().query<{ n: string }>(`select count(*)::text as n from "${table}"`);
  return Number(rows[0].n);
}

/** Published versions of the persona with this name. */
export async function versionCountOf(name: string): Promise<number> {
  const { rows } = await e2ePool().query<{ n: string }>(
    "select count(*)::text as n from persona_version v join persona p on p.id = v.persona_id where p.name = $1",
    [name],
  );
  return Number(rows[0].n);
}

/** Personas whose name starts with `prefix`. */
export async function personaCountLike(prefix: string): Promise<number> {
  const { rows } = await e2ePool().query<{ n: string }>("select count(*)::text as n from persona where name like $1", [`${prefix}%`]);
  return Number(rows[0].n);
}

/** Id of a persona by name (the synthetic data is reset before each run). */
export async function personaIdByName(name: string): Promise<string> {
  const { rows } = await e2ePool().query<{ id: string }>("select id from persona where name = $1", [name]);
  if (!rows[0]) throw new Error(`no persona named ${name}`);
  return rows[0].id;
}

/** A synthetic assignment written straight to the e2e database (for drafts and edge cases). */
export async function insertAssignment(values: {
  classroomId: string;
  title: string;
  published: boolean;
  imagesEnabled?: boolean;
  topic?: string;
}) {
  const f = fixture();
  const { rows } = await e2ePool().query<{ id: string }>(
    `insert into assignment (classroom_id, created_by_id, title, instructions, subject, topic, grade_level, learning_objective, persona_version_id, policy, published_at, images_enabled)
     values ($1, $2, $3, 'Sentetik yönerge metni.', 'matematik', $7, 10, 'Sentetik hedef.', $4, '{"hintLimit":null,"answerPolicy":null,"responseLength":null}', $5, $6)
     returning id`,
    [
      values.classroomId,
      f.users.teacher.id,
      values.title,
      f.assignmentPersona.versionId,
      values.published ? new Date() : null,
      values.imagesEnabled ?? false,
      values.topic ?? "",
    ],
  );
  return rows[0].id;
}

/** Persona versions used by this assignment's student sessions, oldest first. */
export async function sessionVersions(assignmentId: string): Promise<number[]> {
  const { rows } = await e2ePool().query<{ version: number }>(
    `select v.version from learning_session s join persona_version v on v.id = s.persona_version_id
     where s.assignment_id = $1 order by s.created_at`,
    [assignmentId],
  );
  return rows.map((r) => r.version);
}

export async function assignmentIdByTitle(title: string): Promise<string> {
  const { rows } = await e2ePool().query<{ id: string }>("select id from assignment where title = $1", [title]);
  if (!rows[0]) throw new Error(`no assignment titled ${title}`);
  return rows[0].id;
}

/** Audit events of one action (they hold ids and counts only). */
export async function auditCount(action: string): Promise<number> {
  const { rows } = await e2ePool().query<{ n: string }>("select count(*)::text as n from audit_event where action = $1", [action]);
  return Number(rows[0].n);
}

/** A synthetic class of the fixture teacher, with the given students enrolled (web robot on). */
export async function insertClassroom(name: string, studentIds: string[]) {
  const f = fixture();
  const { rows } = await e2ePool().query<{ id: string }>(
    "insert into classroom (teacher_id, name, join_code, ai_enabled) values ($1, $2, $3, true) returning id",
    [f.users.teacher.id, name, generateJoinCode()],
  );
  for (const studentId of studentIds) {
    await e2ePool().query("insert into enrollment (classroom_id, student_id) values ($1, $2)", [rows[0].id, studentId]);
  }
  return rows[0].id;
}
