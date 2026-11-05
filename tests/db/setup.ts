// Runs in every DB test worker before the test files import anything from src/.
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
});

afterAll(async () => {
  const { pool } = await import("@/db");
  await pool.end();
});
