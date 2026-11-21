// Research and evaluation (Phase 8C). Kept apart from everything about real students: these
// tables reference no class, assignment, student, conversation or grade. Evaluation runs hold
// synthetic results only (checked before they are stored).
import { integer, jsonb, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { user } from "./auth";

/**
 * Explicit access to the evaluation dashboard, granted by an admin to an admin or researcher
 * account with a recorded basis. The role alone is not enough.
 */
export const researchAccess = pgTable("research_access", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  grantedById: text("granted_by_id").references(() => user.id, { onDelete: "set null" }),
  /** Why this account may see evaluation results (e.g. the project and its approval). */
  basis: varchar("basis", { length: 300 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** One run of the synthetic comparative evaluation (configuration, hashes and the full report). */
export const evaluationRun = pgTable("evaluation_run", {
  id: uuid("id").primaryKey().defaultRandom(),
  experimentId: varchar("experiment_id", { length: 48 }).notNull(),
  title: varchar("title", { length: 120 }).notNull(),
  seed: integer("seed").notNull(),
  repetitions: integer("repetitions").notNull(),
  configHash: varchar("config_hash", { length: 64 }).notNull(),
  scenarioSetVersion: varchar("scenario_set_version", { length: 16 }).notNull(),
  scenarioSetHash: varchar("scenario_set_hash", { length: 64 }).notNull(),
  config: jsonb("config").notNull(),
  report: jsonb("report").notNull(),
  reportMarkdown: text("report_markdown").notNull(),
  createdById: text("created_by_id").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
