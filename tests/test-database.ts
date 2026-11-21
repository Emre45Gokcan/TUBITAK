// Shared by the DB tests and the E2E setup: they only ever touch a throwaway local database.
import os from "node:os";
import path from "node:path";
import { isLocalDatabaseUrl } from "../src/lib/seed-safety";

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5433/app_test";
export const E2E_DATABASE_URL = process.env.E2E_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5433/app_e2e";
/** Photos sent during E2E runs (synthetic only); emptied by the E2E global setup. */
export const E2E_IMAGE_DIR = path.join(os.tmpdir(), "tubitak-e2e-images");
/** Teachers' resource files uploaded during E2E runs (synthetic only); emptied by the E2E global setup. */
export const E2E_RESOURCE_DIR = path.join(os.tmpdir(), "tubitak-e2e-resources");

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
  "evaluation_run",
  "research_access",
  "agent_decision_review",
  "agent_recommendation",
  "agent_plan",
  "safeguarding_event",
  "agent_decision",
  "quiz_response",
  "quiz_attempt",
  "quiz_version",
  "quiz",
  "message_source",
  "assignment_resource",
  "resource_chunk",
  "learning_resource",
  "usage_event",
  "usage_limit_request",
  "platform_setting",
  "personalization_decision",
  "assessment_correction",
  "assessment_record",
  "assessment_import",
  "audit_event",
  "response_review",
  "deletion_request",
  "assignment",
  "persona_version",
  "persona",
  "student_image",
  "storage_deletion_queue",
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
