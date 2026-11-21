// Mini assessments (Phase 7C): teacher-made formative checks with immutable published versions.
// Kept apart from official assessment records (assessment_record): nothing here is ever copied
// there automatically. Answers and scores live only in these tables (retention-bound, deletable),
// never in the audit log.
import {
  type AnyPgColumn,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import type { QuizContent, ResponseAnswer } from "../../lib/quiz";
import { assignment } from "./assignments";
import { user } from "./auth";
import { classroom } from "./classes";

export const quizItemType = pgEnum("quiz_item_type", ["multiple_choice", "short_answer", "teach_back"]);
export const quizAttemptStatus = pgEnum("quiz_attempt_status", ["awaiting_review", "scored"]);

/** Scores are kept as numbers with one decimal place at most (0.5 steps). */
const score = (name: string) => numeric(name, { precision: 6, scale: 2, mode: "number" });

/**
 * One mini assessment of one class. `draft` is what the teacher edits; students only ever see a
 * published version (`currentVersionId`). Publishing creates a new immutable version, so earlier
 * attempts keep the questions, keys and rubric they were answered against. Status is derived:
 * archived (archivedAt), published (currentVersionId), otherwise draft.
 */
export const quiz = pgTable(
  "quiz",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    classroomId: uuid("classroom_id")
      .notNull()
      .references(() => classroom.id, { onDelete: "cascade" }),
    createdById: text("created_by_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Optional: an assignment of the same class (composite foreign key below). */
    assignmentId: uuid("assignment_id"),
    draft: jsonb("draft").$type<QuizContent>().notNull(),
    /** Bumped on every draft change (optimistic concurrency for the editor). */
    draftRevision: integer("draft_revision").default(1).notNull(),
    /** The draft revision the current version was published from (unpublished changes: differs). */
    publishedRevision: integer("published_revision"),
    currentVersionId: uuid("current_version_id").references((): AnyPgColumn => quizVersion.id, { onDelete: "set null" }),
    /** "manual" release mode: when the teacher made results visible (null: hidden). */
    resultsReleasedAt: timestamp("results_released_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("quiz_classroom_idx").on(table.classroomId, table.createdAt),
    // Target of quiz_attempt's composite foreign key (an attempt is always in its quiz's class).
    unique("quiz_id_classroom_unique").on(table.id, table.classroomId),
    foreignKey({
      name: "quiz_assignment_fk",
      columns: [table.assignmentId, table.classroomId],
      foreignColumns: [assignment.id, assignment.classroomId],
    }),
  ],
);

/** A published snapshot (questions, keys, rubrics, settings). Never updated (trigger). */
export const quizVersion = pgTable(
  "quiz_version",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quizId: uuid("quiz_id")
      .notNull()
      .references(() => quiz.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    content: jsonb("content").$type<QuizContent>().notNull(),
    createdById: text("created_by_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [unique("quiz_version_quiz_version_unique").on(table.quizId, table.version)],
);

/**
 * One submission of one student (answers are sent all at once; there is no half-saved attempt).
 * `attemptNumber` is unique per student and quiz, so concurrent submissions can't exceed the
 * attempt limit. `finalScore` is set only when every answer has a final score: multiple choice
 * automatically, written answers only by the teacher's explicit confirmation.
 */
export const quizAttempt = pgTable(
  "quiz_attempt",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quizId: uuid("quiz_id").notNull(),
    versionId: uuid("version_id")
      .notNull()
      .references(() => quizVersion.id, { onDelete: "cascade" }),
    classroomId: uuid("classroom_id")
      .notNull()
      .references(() => classroom.id, { onDelete: "cascade" }),
    studentId: text("student_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    attemptNumber: smallint("attempt_number").notNull(),
    status: quizAttemptStatus("status").notNull(),
    autoScore: score("auto_score").notNull(),
    maxScore: score("max_score").notNull(),
    finalScore: score("final_score"),
    /** The teacher's overall feedback (shown to the student per the release settings). */
    feedback: varchar("feedback", { length: 1000 }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).defaultNow().notNull(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewedById: text("reviewed_by_id").references(() => user.id, { onDelete: "set null" }),
  },
  (table) => [
    foreignKey({
      name: "quiz_attempt_quiz_fk",
      columns: [table.quizId, table.classroomId],
      foreignColumns: [quiz.id, quiz.classroomId],
    }).onDelete("cascade"),
    unique("quiz_attempt_number_unique").on(table.quizId, table.studentId, table.attemptNumber),
    index("quiz_attempt_classroom_idx").on(table.classroomId, table.submittedAt),
    index("quiz_attempt_student_idx").on(table.studentId),
  ],
);

/**
 * One answer. The student's answer and the automatic score are fixed once written (trigger);
 * the AI suggestion (labelled as such, never shown to students) and the teacher's confirmed score
 * and feedback are separate columns.
 */
export const quizResponse = pgTable(
  "quiz_response",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => quizAttempt.id, { onDelete: "cascade" }),
    itemId: varchar("item_id", { length: 40 }).notNull(),
    itemType: quizItemType("item_type").notNull(),
    answer: jsonb("answer").$type<ResponseAnswer>().notNull(),
    maxScore: score("max_score").notNull(),
    /** Multiple choice only: deterministic, from the server-side key. */
    autoScore: score("auto_score"),
    aiScore: score("ai_score"),
    aiFeedback: varchar("ai_feedback", { length: 1000 }),
    aiSuggestedAt: timestamp("ai_suggested_at", { withTimezone: true }),
    teacherScore: score("teacher_score"),
    teacherFeedback: varchar("teacher_feedback", { length: 1000 }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    confirmedById: text("confirmed_by_id").references(() => user.id, { onDelete: "set null" }),
  },
  (table) => [unique("quiz_response_attempt_item_unique").on(table.attemptId, table.itemId)],
);
