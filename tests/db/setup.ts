// Runs in every DB test worker before the test files import anything from src/.
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, vi } from "vitest";
import { TEST_DATABASE_URL, assertThrowawayDatabase } from "../test-database";

process.env.DATABASE_URL = assertThrowawayDatabase(TEST_DATABASE_URL);
// Fake STT/LLM/TTS; no keys, so nothing could be billed even if the mock were bypassed.
process.env.ROBOT_AI_MOCK = "1";
process.env.ANTHROPIC_API_KEY = "";
process.env.OPENAI_API_KEY = "";
delete process.env.VERCEL;
delete process.env.VERCEL_ENV;
delete process.env.WEB_ROBOT_ENABLED;
for (const key of ["ASSESSMENTS_ENABLED", "PERSONALIZATION_ENABLED", "MINI_ASSESSMENTS_ENABLED", "MINI_ASSESSMENT_AI_ENABLED", "AGENTIC_ENABLED", "TRANSCRIPT_ACCESS_ENABLED"]) {
  delete process.env[key];
}
// Photos go to a throwaway folder, emptied before every test (never .data/student-images).
export const IMAGE_DIRECTORY = mkdtempSync(path.join(os.tmpdir(), "tubitak-db-images-"));
process.env.IMAGE_STORAGE_DIR = IMAGE_DIRECTORY;
delete process.env.IMAGE_STORAGE;
delete process.env.STUDENT_IMAGES_ENABLED;
// Teachers' resource files: another throwaway folder (never .data/learning-resources).
export const RESOURCE_DIRECTORY = mkdtempSync(path.join(os.tmpdir(), "tubitak-db-resources-"));
process.env.RESOURCE_STORAGE_DIR = RESOURCE_DIRECTORY;
delete process.env.RESOURCE_STORAGE;
delete process.env.RESOURCES_ENABLED;

// Belt and braces: any request to a paid AI API fails the test.
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (/(^|\.)(openai|anthropic)\.com$/.test(url.hostname)) {
    throw new Error(`Paid API request blocked in tests: ${url.hostname}`);
  }
  return realFetch(input, init);
}) as typeof fetch;

// Route handlers read the client IP and call refresh(); there is no Next.js request here.
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-real-ip": "203.0.113.7" }) }));
vi.mock("next/cache", () => ({ refresh: () => {} }));
// `connection()` marks a route as per-request; outside Next.js it would throw.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}));
// Sessions are faked per test (see session-mock.ts); the real Better Auth session is covered by E2E.
vi.mock("@/server/session", () => import("./session-mock"));

beforeEach(async () => {
  const { resetDatabase } = await import("./helpers");
  await resetDatabase();
  rmSync(path.join(IMAGE_DIRECTORY, "student-images"), { recursive: true, force: true });
  rmSync(path.join(RESOURCE_DIRECTORY, "learning-resources"), { recursive: true, force: true });
});

afterAll(async () => {
  const { pool } = await import("@/db");
  await pool.end();
  rmSync(IMAGE_DIRECTORY, { recursive: true, force: true });
  rmSync(RESOURCE_DIRECTORY, { recursive: true, force: true });
});
