// Phase 4: teacher reviews of AI replies and student deletion requests.
import { boolean, index, integer, pgEnum, pgTable, text, timestamp, unique, uuid, varchar } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { classroom } from "./classes";
import { learningMessage } from "./companion";

export const reviewVerdict = pgEnum("review_verdict", ["needs_review", "incorrect", "helpful"]);

/**
 * A teacher's judgement of one robot reply (only possible where transcript access is on).
 * Deleted with the message, so retention and deletion requests remove it too. Students never see it.
 */
export const responseReview = pgTable(
  "response_review",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    messageId: uuid("message_id")
      .notNull()
      .references(() => learningMessage.id, { onDelete: "cascade" }),
    reviewerId: text("reviewer_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    verdict: reviewVerdict("verdict").notNull(),
    /** The teacher's own note (≤ 500 characters); never copied to the audit log. */
    note: varchar("note", { length: 500 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [unique("response_review_message_reviewer_unique").on(table.messageId, table.reviewerId)],
);

export const deletionRequestStatus = pgEnum("deletion_request_status", ["pending", "completed", "rejected"]);

/**
 * A student's request to delete their web robot conversations (all classes, or one).
 * Kept after completion as the record that the request was handled: it holds ids, dates and a
 * count, never conversation content.
 */
export const deletionRequest = pgTable(
  "deletion_request",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studentId: text("student_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Null: every class. */
    classroomId: uuid("classroom_id").references(() => classroom.id, { onDelete: "set null" }),
    status: deletionRequestStatus("status").default("pending").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedById: text("resolved_by_id").references(() => user.id, { onDelete: "set null" }),
    /** Admin's reason when rejecting (no student content). */
    resolution: varchar("resolution", { length: 300 }),
    deletedSessions: integer("deleted_sessions"),
    /** The student also asked for their assessment results to be deleted (the admin decides). */
    includeAssessments: boolean("include_assessments").default(false).notNull(),
    deletedAssessments: integer("deleted_assessments"),
    /** Mini assessment submissions deleted with the request (formative data, always in scope). */
    deletedQuizAttempts: integer("deleted_quiz_attempts"),
  },
  (table) => [index("deletion_request_status_idx").on(table.status, table.createdAt)],
);
