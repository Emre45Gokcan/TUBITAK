// Prepares the local `app_e2e` database with synthetic accounts only (no real student data).
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client, Pool } from "pg";
import * as schema from "../../src/db/schema";
import { generateJoinCode } from "../../src/lib/join-code";
import { findPersonaTemplate } from "../../src/lib/persona-templates";
import { APP_TABLES, E2E_DATABASE_URL, E2E_IMAGE_DIR, E2E_RESOURCE_DIR, assertThrowawayDatabase } from "../test-database";
import { E2E_PASSWORD, type Fixture, STATE_DIR, fixturePath } from "./support";

async function ensureDatabase(url: string) {
  const target = new URL(url);
  const name = target.pathname.slice(1);
  const admin = new URL(url);
  admin.pathname = "/postgres";
  const client = new Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    const { rowCount } = await client.query("select 1 from pg_database where datname = $1", [name]);
    if (!rowCount) await client.query(`create database "${name}"`);
  } finally {
    await client.end();
  }
}

export default async function globalSetup() {
  const url = assertThrowawayDatabase(E2E_DATABASE_URL);
  await ensureDatabase(url);
  const pool = new Pool({ connectionString: url });
  const db = drizzle({ client: pool, schema });
  try {
    await migrate(db, { migrationsFolder: "drizzle" });
    await db.execute(sql.raw(`truncate ${APP_TABLES.map((t) => `"${t}"`).join(", ")} cascade`));
    // Photos from earlier runs: their records were just truncated.
    rmSync(E2E_IMAGE_DIR, { recursive: true, force: true });
    rmSync(E2E_RESOURCE_DIR, { recursive: true, force: true });

    const password = await hashPassword(E2E_PASSWORD);
    async function account(key: string, name: string, role: "student" | "teacher" | "admin" | "researcher") {
      const id = randomUUID();
      const email = `e2e-${key}@example.com`;
      await db.insert(schema.user).values({ id, name, email, emailVerified: true, role, status: "active" });
      await db.insert(schema.account).values({ id: randomUUID(), accountId: id, providerId: "credential", userId: id, password });
      return { id, email, name };
    }

    const teacher = await account("ogretmen", "Sentetik Öğretmen", "teacher");
    const otherTeacher = await account("ogretmen-2", "Sentetik Diğer Öğretmen", "teacher");
    const studentA = await account("ogrenci-a", "Sentetik Öğrenci A", "student");
    const studentB = await account("ogrenci-b", "Sentetik Öğrenci B", "student");
    const outsider = await account("ogrenci-c", "Sentetik Öğrenci C", "student");
    const admin = await account("yonetici", "Sentetik Yönetici", "admin");
    // Phase 8C: a researcher account (no grant yet; the evaluation spec has the admin grant it).
    const researcher = await account("arastirmaci", "Sentetik Araştırmacı", "researcher");

    const [math, physics, otherClass] = await db
      .insert(schema.classroom)
      .values([
        { teacherId: teacher.id, name: "E2E 10-A Matematik", joinCode: generateJoinCode(), aiEnabled: true },
        { teacherId: teacher.id, name: "E2E 11-B Fizik", joinCode: generateJoinCode(), aiEnabled: false },
        { teacherId: otherTeacher.id, name: "E2E Başka Öğretmenin Sınıfı", joinCode: generateJoinCode(), aiEnabled: true },
      ])
      .returning({ id: schema.classroom.id });
    await db.insert(schema.enrollment).values([
      { classroomId: math.id, studentId: studentA.id },
      { classroomId: math.id, studentId: studentB.id },
      { classroomId: physics.id, studentId: studentA.id },
    ]);

    // A synthetic robot for the Raspberry Pi client regression test (local database only).
    const { generateDeviceId, generateDeviceToken } = await import("./robot-credentials");
    const { token, hash, hint } = generateDeviceToken();
    const deviceId = generateDeviceId();
    await db.insert(schema.robot).values({ name: "E2E Robot", deviceId, tokenHash: hash, tokenHint: hint });

    // A published persona (version 1) for the assignment tests, from a ready-made template.
    const mentor = findPersonaTemplate("adim-adim-mentor")!.config;
    const config = { ...mentor, character: { ...mentor.character, name: "E2E Ödev Personası" } };
    const [assignmentPersona] = await db
      .insert(schema.persona)
      .values({ ownerId: teacher.id, name: config.character.name, draft: config, publishedRevision: 1 })
      .returning({ id: schema.persona.id });
    const [assignmentVersion] = await db
      .insert(schema.personaVersion)
      .values({ personaId: assignmentPersona.id, version: 1, config, createdById: teacher.id })
      .returning({ id: schema.personaVersion.id });

    const fixture: Fixture = {
      users: { teacher, otherTeacher, studentA, studentB, outsider, admin, researcher },
      classrooms: { math: math.id, physics: physics.id, otherClass: otherClass.id },
      robot: { deviceId, token },
      assignmentPersona: { id: assignmentPersona.id, versionId: assignmentVersion.id, name: config.character.name },
    };
    mkdirSync(STATE_DIR, { recursive: true });
    writeFileSync(fixturePath, JSON.stringify(fixture, null, 2), { mode: 0o600 });
  } finally {
    await pool.end();
  }
}
