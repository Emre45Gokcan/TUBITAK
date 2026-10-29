import { readFileSync } from "node:fs";
import path from "node:path";
import { type Page, expect } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL, assertThrowawayDatabase } from "../test-database";

/** Local, git-ignored: fixture ids, the synthetic robot token and signed-in browser states. */
export const STATE_DIR = path.resolve("tests/e2e/.state");
export const fixturePath = path.join(STATE_DIR, "fixture.json");
export const E2E_PASSWORD = "e2e-sentetik-sifre-2026";

type Person = { id: string; email: string; name: string };
export type Fixture = {
  users: Record<"teacher" | "otherTeacher" | "studentA" | "studentB" | "outsider", Person>;
  classrooms: Record<"math" | "physics" | "otherClass", string>;
  robot: { deviceId: string; token: string };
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
  table: "learning_session" | "learning_message" | "robot_message" | "companion_audio" | "persona" | "persona_version",
) {
  const { rows } = await e2ePool().query<{ n: string }>(`select count(*)::text as n from "${table}"`);
  return Number(rows[0].n);
}

/** Id of a persona by name (the synthetic data is reset before each run). */
export async function personaIdByName(name: string): Promise<string> {
  const { rows } = await e2ePool().query<{ id: string }>("select id from persona where name = $1", [name]);
  if (!rows[0]) throw new Error(`no persona named ${name}`);
  return rows[0].id;
}
