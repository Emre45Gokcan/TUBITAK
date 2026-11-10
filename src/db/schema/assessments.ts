// Assessment results imported by teachers (Phase 6), and where they shaped the AI's help.
// Grades live only here (deletable, retention-bound), never in the audit log.
import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { assignment } from "./assignments";
import { user } from "./auth";
import { classroom } from "./classes";
import { learningMessage } from "./companion";

export const assessmentImportStatus = pgEnum("assessment_import_status", ["preview", "completed", "cancelled", "reverted"]);

/** What a preview found, kept only until the import is confirmed or cancelled (then cleared). */
export type ImportPreview = {
  rows: {
    row: number;
    studentId: string;
    title: string;
    subject: string;
    topic: string;
    score: number;
    maxScore: number;
    date: string;
    key: string;
    /** new: will be added; existing: identical record already there; conflict: same assessment, other score (never overwritten). */
    status: "new" | "existing" | "conflict";
  }[];
  errors: { row: number; column?: string; message: string }[];
  duplicates: { row: number; message: string }[];
  warnings: { row: number; column?: string; message: string }[];
};

/**
 * One uploaded file for one class. The class comes from the page the teacher used, never from the
 * file. The file itself is not kept: a preview holds the checked rows until it is confirmed,
 * cancelled or expires; afterwards only counts, the file name and its hash remain (history).
 */
export const assessmentImport = pgTable(
  "assessment_import",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    classroomId: uuid("classroom_id")
      .notNull()
      .references(() => classroom.id, { onDelete: "cascade" }),
    createdById: text("created_by_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    fileName: varchar("file_name", { length: 120 }).notNull(),
    fileType: varchar("file_type", { length: 4 }).notNull(),
    /** SHA-256 of the uploaded bytes: shows when the same file was imported before. */
    contentHash: varchar("content_hash", { length: 64 }).notNull(),
    status: assessmentImportStatus("status").default("preview").notNull(),
    preview: jsonb("preview").$type<ImportPreview>(),
    dataRows: integer("data_rows").default(0).notNull(),
    validRows: integer("valid_rows").default(0).notNull(),
    errorRows: integer("error_rows").default(0).notNull(),
    insertedCount: integer("inserted_count"),
    skippedCount: integer("skipped_count"),
    revertedCount: integer("reverted_count"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    /** A preview not confirmed by then is cancelled by the cleanup. */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    revertedAt: timestamp("reverted_at", { withTimezone: true }),
  },
  (table) => [index("assessment_import_classroom_idx").on(table.classroomId, table.createdAt)],
);

/**
 * One student's result in one assessment, in one class. `key` (subject, topic, title, date) is
 * unique per student and class, so importing the same result twice adds nothing and a different
 * score for the same assessment is a conflict the teacher resolves by correcting, never silently.
 */
export const assessmentRecord = pgTable(
  "assessment_record",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    classroomId: uuid("classroom_id")
      .notNull()
      .references(() => classroom.id, { onDelete: "cascade" }),
    studentId: text("student_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    importId: uuid("import_id").references(() => assessmentImport.id, { onDelete: "set null" }),
    title: varchar("title", { length: 160 }).notNull(),
    subject: varchar("subject", { length: 32 }).notNull(),
    topic: varchar("topic", { length: 120 }).notNull(),
    score: numeric("score", { precision: 8, scale: 2, mode: "number" }).notNull(),
    maxScore: numeric("max_score", { precision: 8, scale: 2, mode: "number" }).notNull(),
    assessmentDate: date("assessment_date", { mode: "string" }).notNull(),
    key: text("key").notNull(),
    /** Incremented by every correction. */
    revision: integer("revision").default(1).notNull(),
    createdById: text("created_by_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("assessment_record_student_key_unique").on(table.classroomId, table.studentId, table.key),
    index("assessment_record_student_idx").on(table.studentId, table.subject, table.assessmentDate),
    index("assessment_record_import_idx").on(table.importId),
    check("assessment_record_score_range", sql`${table.maxScore} > 0 and ${table.score} >= 0 and ${table.score} <= ${table.maxScore}`),
  ],
);

/**
 * Before/after values of a teacher's correction, with the reason. Kept with the record (deleted
 * with it); the audit log only says which fields changed.
 */
export const assessmentCorrection = pgTable(
  "assessment_correction",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    recordId: uuid("record_id")
      .notNull()
      .references(() => assessmentRecord.id, { onDelete: "cascade" }),
    correctedById: text("corrected_by_id").references(() => user.id, { onDelete: "set null" }),
    changes: jsonb("changes").$type<Record<string, { from: string | number; to: string | number }>>().notNull(),
    reason: varchar("reason", { length: 300 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("assessment_correction_record_idx").on(table.recordId, table.createdAt)],
);

/**
 * A robot reply that was shaped by assessment results: exactly what context was sent and which
 * records it came from. Deleted with the reply (conversation retention, deletion requests).
 */
export const personalizationDecision = pgTable("personalization_decision", {
  id: uuid("id").primaryKey().defaultRandom(),
  messageId: uuid("message_id")
    .notNull()
    .unique("personalization_decision_message_unique")
    .references(() => learningMessage.id, { onDelete: "cascade" }),
  assignmentId: uuid("assignment_id")
    .notNull()
    .references(() => assignment.id, { onDelete: "cascade" }),
  recordIds: uuid("record_ids").array().notNull(),
  context: text("context").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
