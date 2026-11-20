// Teacher-supervised agentic assistance (Phase 8A): one decision record per stored student reply.
// It holds codes, counts and server-written summaries (teacher material titles, result ranges),
// never the student's message or the model's free text. It is deleted with the message, so
// conversation retention and deletion requests remove it; it is never copied to the audit log.
import { index, integer, jsonb, pgEnum, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import type { AgentStep } from "../../lib/agent";
import { assignment } from "./assignments";
import { user } from "./auth";
import { classroom } from "./classes";
import { learningMessage } from "./companion";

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
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("agent_decision_assignment_idx").on(table.assignmentId, table.createdAt),
    index("agent_decision_classroom_idx").on(table.classroomId, table.createdAt),
  ],
);
