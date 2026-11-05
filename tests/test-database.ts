// Shared by the DB tests and the E2E setup: they only ever touch a throwaway local database.
import { isLocalDatabaseUrl } from "../src/lib/seed-safety";

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5433/app_test";
export const E2E_DATABASE_URL = process.env.E2E_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5433/app_e2e";

/** Refuses anything but a local database whose name ends in _test or _e2e (never `app`, never Neon). */
export function assertThrowawayDatabase(url: string): string {
  const name = new URL(url).pathname.slice(1);
  if (!isLocalDatabaseUrl(url) || !/_(test|e2e)$/.test(name)) {
    throw new Error(`Tests only run against a local *_test / *_e2e database, not "${name}" on ${new URL(url).hostname}.`);
  }
  return url;
}

/** Every app table, children first. */
export const APP_TABLES = [
  "audit_event",
  "response_review",
  "deletion_request",
  "assignment",
  "persona_version",
  "persona",
  "companion_audio",
  "learning_message",
  "learning_session",
  "robot_audio",
  "robot_message",
  "robot",
  "enrollment",
  "classroom",
  "action_rate_limit",
  "rate_limit",
  "verification",
  "session",
  "account",
  "user",
];
