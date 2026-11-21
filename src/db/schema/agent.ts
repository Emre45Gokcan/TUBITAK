// Teacher-supervised agentic assistance (Phase 8A): one decision record per stored student reply.
// It holds codes, counts and server-written summaries (teacher material titles, result ranges),
// never the student's message or the model's free text. It is deleted with the message, so
// conversation retention and deletion requests remove it; it is never copied to the audit log.
import { index, integer, jsonb, pgEnum, pgTable, real, text, timestamp, unique, uuid, varchar } from "drizzle-orm/pg-core";
import type { AgentDecision, AgentStep, SessionPlan } from "../../lib/agent";
import { assignment } from "./assignments";
import { user } from "./auth";
import { classroom } from "./classes";
import { learningMessage, learningSession } from "./companion";
import { personaVersion } from "./personas";

export const agentOutcome = pgEnum("agent_outcome", ["adapted", "fallback"]);

export const agentDecision = pgTable(
  "agent_decision",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    messageId: uuid("message_id")
      .notNull()
      .unique("agent_decision_message_unique")
      .references(() => learningMessage.id, { onDelete: "cascade" }),
    classroomId: uuid("classroom_id")
      .notNull()
      .references(() => classroom.id, { onDelete: "cascade" }),
    assignmentId: uuid("assignment_id")
      .notNull()
      .references(() => assignment.id, { onDelete: "cascade" }),
    studentId: text("student_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    outcome: agentOutcome("outcome").notNull(),
    fallbackReason: varchar("fallback_reason", { length: 32 }),
    strategy: varchar("strategy", { length: 32 }),
    /** Rationale codes (see DECISION_RATIONALES). */
    rationale: jsonb("rationale").$type<string[]>().default([]).notNull(),
    steps: jsonb("steps").$type<AgentStep[]>().default([]).notNull(),
    /** The teacher-readable explanation (built from the codes and summaries above). */
    explanation: varchar("explanation", { length: 2000 }).notNull(),
    planner: varchar("planner", { length: 16 }).notNull(),
    model: varchar("model", { length: 64 }),
    durationMs: integer("duration_ms").notNull(),
    /** The session plan after this decision (Phase 8B): strategy codes, current step, transition, signal. */
    plan: jsonb("plan").$type<NonNullable<AgentDecision["plan"]>>(),
    /** Planning tokens and estimated cost of the run (per-run caps; not a provider charge). */
    runTokens: integer("run_tokens"),
    runCostUsd: real("run_cost_usd"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("agent_decision_assignment_idx").on(table.assignmentId, table.createdAt),
    index("agent_decision_classroom_idx").on(table.classroomId, table.createdAt),
  ],
);

/**
 * The support plan of one learning session (Phase 8B): strategy codes and step states only, no
 * scores, levels or labels. One per session, deleted with it (retention, deletion requests); a new
 * session (e.g. after the teacher edits the assignment) starts a new plan from fresh evidence.
 */
export const agentPlan = pgTable("agent_plan", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id")
    .notNull()
    .unique("agent_plan_session_unique")
    .references(() => learningSession.id, { onDelete: "cascade" }),
  classroomId: uuid("classroom_id")
    .notNull()
    .references(() => classroom.id, { onDelete: "cascade" }),
  assignmentId: uuid("assignment_id")
    .notNull()
    .references(() => assignment.id, { onDelete: "cascade" }),
  studentId: text("student_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  /** The persona version and assignment revision the plan was made under (from the session). */
  personaVersionId: uuid("persona_version_id")
    .notNull()
    .references(() => personaVersion.id, { onDelete: "restrict" }),
  assignmentRevision: integer("assignment_revision").notNull(),
  plan: jsonb("plan").$type<SessionPlan>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export const reviewVerdictAgent = pgEnum("agent_review_verdict", ["approved", "rejected", "corrected"]);

/**
 * The teacher's review of one decision (Phase 8B). A rejection pauses the agent for that session;
 * a correction sets that session's current step. Nothing changes global rules or trains anything.
 * Deleted with the decision (so with the conversation).
 */
export const agentDecisionReview = pgTable(
  "agent_decision_review",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    decisionId: uuid("decision_id")
      .notNull()
      .references(() => agentDecision.id, { onDelete: "cascade" }),
    reviewerId: text("reviewer_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    verdict: reviewVerdictAgent("verdict").notNull(),
    correctedStrategy: varchar("corrected_strategy", { length: 32 }),
    /** The teacher's own note (never copied to the audit log). */
    note: varchar("note", { length: 500 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [unique("agent_decision_review_decision_unique").on(table.decisionId)],
);

export const recommendationStatus = pgEnum("agent_recommendation_status", ["draft", "acknowledged", "dismissed"]);

/**
 * A draft recommendation for the teacher (Phase 8B), from counts over decisions of at least the
 * minimum group of students (no names, no individual results). Never applied automatically; the
 * teacher acknowledges or dismisses it. Deleted after the conversation retention period.
 */
export const agentRecommendation = pgTable(
  "agent_recommendation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    classroomId: uuid("classroom_id")
      .notNull()
      .references(() => classroom.id, { onDelete: "cascade" }),
    assignmentId: uuid("assignment_id")
      .notNull()
      .references(() => assignment.id, { onDelete: "cascade" }),
    kind: varchar("kind", { length: 32 }).notNull(),
    text: varchar("text", { length: 1000 }).notNull(),
    evidence: jsonb("evidence").$type<Record<string, number>>().default({}).notNull(),
    status: recommendationStatus("status").default("draft").notNull(),
    createdById: text("created_by_id").references(() => user.id, { onDelete: "set null" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("agent_recommendation_assignment_idx").on(table.assignmentId, table.createdAt)],
);
