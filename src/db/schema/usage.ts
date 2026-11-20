// Web robot usage metering, budgets and platform settings (Phase 7A).
// Usage events hold counts and token numbers only, never message text.
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  real,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
// Relative imports: drizzle-kit loads schema files without the "@/" path alias.
import type { UsageLimitOverrides } from "../../lib/usage";
import { assignment } from "./assignments";
import { user } from "./auth";
import { classroom } from "./classes";

/**
 * student: a student's robot turn (counts toward class budgets); preview: a teacher's preview;
 * assessment: AI help a teacher asked for in mini assessments (drafting questions, suggesting
 * scores; Phase 7C), never counted toward students' budgets; agent: one decision phase of the
 * teacher-supervised agent (Phase 8A), counted against the agent's own daily budgets.
 */
export const usagePurpose = pgEnum("usage_purpose", ["student", "preview", "assessment", "agent"]);
export const usageStatus = pgEnum("usage_status", ["started", "completed", "failed"]);

/**
 * One web robot turn, written before the AI is called (so budgets are checked against it) and
 * completed afterwards with what was measured. Failed turns still count toward budgets.
 * `inputTokens`/`outputTokens` are the provider's numbers when `tokensMeasured`, otherwise an
 * estimate from the request size (e.g. with the development mock).
 */
export const usageEvent = pgTable(
  "usage_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Null for the persona sandbox (no class). */
    classroomId: uuid("classroom_id").references(() => classroom.id, { onDelete: "cascade" }),
    assignmentId: uuid("assignment_id").references(() => assignment.id, { onDelete: "set null" }),
    purpose: usagePurpose("purpose").notNull(),
    status: usageStatus("status").default("started").notNull(),
    /** Istanbul calendar day: budgets are per day. */
    day: date("day", { mode: "string" }).notNull(),
    voice: boolean("voice").default(false).notNull(),
    image: boolean("image").default(false).notNull(),
    model: varchar("model", { length: 64 }),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    tokensMeasured: boolean("tokens_measured").default(false).notNull(),
    recordingSeconds: real("recording_seconds"),
    spokenChars: integer("spoken_chars"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("usage_event_classroom_day_idx").on(table.classroomId, table.day),
    index("usage_event_user_day_idx").on(table.userId, table.day),
  ],
);

export const usageLimitRequestStatus = pgEnum("usage_limit_request_status", ["pending", "approved", "rejected"]);

/** A teacher asks an admin for higher class budgets than the platform default allows. */
export const usageLimitRequest = pgTable(
  "usage_limit_request",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    classroomId: uuid("classroom_id")
      .notNull()
      .references(() => classroom.id, { onDelete: "cascade" }),
    requestedById: text("requested_by_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    requested: jsonb("requested").$type<UsageLimitOverrides>().notNull(),
    reason: varchar("reason", { length: 300 }).notNull(),
    status: usageLimitRequestStatus("status").default("pending").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedById: text("resolved_by_id").references(() => user.id, { onDelete: "set null" }),
    resolution: varchar("resolution", { length: 300 }),
  },
  (table) => [index("usage_limit_request_status_idx").on(table.status, table.createdAt)],
);

/** Platform-wide settings an admin changes in the app (e.g. "usage_policy"). */
export const platformSetting = pgTable("platform_setting", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  updatedById: text("updated_by_id").references(() => user.id, { onDelete: "set null" }),
});
