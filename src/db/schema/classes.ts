import { relations } from "drizzle-orm";
import {
  boolean,
  index,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
// Relative imports: drizzle-kit loads schema files without the "@/" path alias.
import type { SupportRules } from "../../lib/assessment";
import type { UsageLimitOverrides } from "../../lib/usage";
import { user } from "./auth";

export const classroom = pgTable(
  "classroom",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Restrict: a teacher who still owns classes can't be hard-deleted by accident.
    teacherId: text("teacher_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 120 }).notNull(),
    description: text("description"),
    joinCode: varchar("join_code", { length: 8 }).notNull().unique(),
    joinEnabled: boolean("join_enabled").default(true).notNull(),
    /** The web robot for students of this class. Only the owning teacher turns it on; off by default. */
    aiEnabled: boolean("ai_enabled").default(false).notNull(),
    /** Free chat with the default robot (needs aiEnabled). Off: students use the robot only inside assignments. */
    generalChatEnabled: boolean("general_chat_enabled").default(true).notNull(),
    /**
     * Whether the class's teacher may read full conversations. Off by default; only an admin turns it
     * on, recording the approved policy it rests on (`transcriptAccessBasis`). Every read is audited.
     */
    transcriptAccess: boolean("transcript_access").default(false).notNull(),
    transcriptAccessBasis: varchar("transcript_access_basis", { length: 300 }),
    /** Days conversations are kept after their last message; null uses the platform default. */
    retentionDays: smallint("retention_days"),
    /**
     * Assessment results may shape the AI's help in this class's assignments (each assignment opts
     * in as well). Teacher switch, off by default; the platform gate PERSONALIZATION_ENABLED applies.
     */
    personalizationEnabled: boolean("personalization_enabled").default(false).notNull(),
    /** Days assessment results are kept after their assessment date; null uses ASSESSMENT_RETENTION_DAYS. */
    assessmentRetentionDays: smallint("assessment_retention_days"),
    /**
     * The class's own daily web robot budgets (Phase 7A), only the keys the teacher set; others use
     * the platform policy. Never enforced above the platform ceiling (see src/lib/usage.ts).
     */
    usageLimits: jsonb("usage_limits").$type<UsageLimitOverrides>().default({}).notNull(),
    /** The class's tuning of the support-suggestion rule (within SUPPORT_RULE_BOUNDS). */
    supportRules: jsonb("support_rules").$type<Partial<SupportRules>>().default({}).notNull(),
    /**
     * Teacher-supervised agentic assistance in this class (Phase 8A). Off by default; also needs the
     * platform switch and an explicitly configured assignment. Switching it off applies at once.
     */
    agentEnabled: boolean("agent_enabled").default(false).notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("classroom_teacher_id_idx").on(table.teacherId)],
);

export const enrollment = pgTable(
  "enrollment",
  {
    classroomId: uuid("classroom_id")
      .notNull()
      .references(() => classroom.id, { onDelete: "cascade" }),
    studentId: text("student_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    enrolledAt: timestamp("enrolled_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.classroomId, table.studentId] }),
    index("enrollment_student_id_idx").on(table.studentId),
  ],
);

export const classroomRelations = relations(classroom, ({ one, many }) => ({
  teacher: one(user, { fields: [classroom.teacherId], references: [user.id] }),
  enrollments: many(enrollment),
}));

export const enrollmentRelations = relations(enrollment, ({ one }) => ({
  classroom: one(classroom, {
    fields: [enrollment.classroomId],
    references: [classroom.id],
  }),
  student: one(user, { fields: [enrollment.studentId], references: [user.id] }),
}));
