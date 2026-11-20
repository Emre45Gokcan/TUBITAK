// Assignments (Phase 3): one class, one pinned persona version, a help policy.
import { relations } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgEnum, pgTable, smallint, text, timestamp, unique, uuid, varchar } from "drizzle-orm/pg-core";
// Relative imports: drizzle-kit loads schema files without the "@/" path alias.
import type { AgentConfig } from "../../lib/agent";
import type { AssignmentPolicy } from "../../lib/assignment";
import { user } from "./auth";
import { classroom } from "./classes";
import { personaVersion } from "./personas";

export const personalizationMode = pgEnum("personalization_mode", ["off", "topic"]);
/** How the persona uses the teacher's selected resources (Phase 7B). Off by default. */
export const sourcesMode = pgEnum("sources_mode", ["off", "prefer", "only"]);

/**
 * Status is derived: archived (archivedAt), published (publishedAt), otherwise draft.
 * `personaVersionId` points at an immutable version: publishing a newer persona version never
 * changes this row; only the teacher's explicit edit does (and bumps `revision`).
 */
export const assignment = pgTable(
  "assignment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    classroomId: uuid("classroom_id")
      .notNull()
      .references(() => classroom.id, { onDelete: "cascade" }),
    createdById: text("created_by_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    title: varchar("title", { length: 160 }).notNull(),
    instructions: text("instructions").notNull(),
    subject: varchar("subject", { length: 32 }).notNull(),
    topic: varchar("topic", { length: 200 }).notNull().default(""),
    gradeLevel: smallint("grade_level").notNull(),
    learningObjective: text("learning_objective").notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }),
    personaVersionId: uuid("persona_version_id")
      .notNull()
      .references(() => personaVersion.id, { onDelete: "restrict" }),
    policy: jsonb("policy").$type<AssignmentPolicy>().notNull(),
    /** Students may send a photo with their messages (Phase 5). Off until the teacher allows it. */
    imagesEnabled: boolean("images_enabled").default(false).notNull(),
    /**
     * "topic": the student's recorded results in this subject (and topic) shape the persona's help
     * (Phase 6). Needs the class switch and the platform gate too. Off by default.
     */
    personalization: personalizationMode("personalization").default("off").notNull(),
    /**
     * Whether students can chat with the robot in this assignment (Phase 7A). Availability only: the
     * class web robot switch still applies, and switching it doesn't change the revision.
     */
    chatEnabled: boolean("chat_enabled").default(true).notNull(),
    /**
     * Source-grounded answers from the resources linked in `assignment_resource` (Phase 7B).
     * "prefer": sources first, general knowledge allowed (and said so); "only": stay within the
     * sources. Both are instructions to the model; retrieval itself is done by the server.
     */
    sourcesMode: sourcesMode("sources_mode").default("off").notNull(),
    /**
     * Teacher-supervised agentic assistance (Phase 8A): the teacher's explicit configuration (null
     * until saved once) and the on/off switch (off by default; switching off needs no revision and
     * applies to the next step of a running decision).
     */
    agentConfig: jsonb("agent_config").$type<AgentConfig>(),
    agentEnabled: boolean("agent_enabled").default(false).notNull(),
    /** Incremented on every saved change; each learning session records the revision it ran under. */
    revision: integer("revision").default(1).notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("assignment_classroom_idx").on(table.classroomId, table.createdAt),
    // Target of assignment_resource's composite foreign key (assignment and resource in one class).
    unique("assignment_id_classroom_unique").on(table.id, table.classroomId),
  ],
);

export const assignmentRelations = relations(assignment, ({ one }) => ({
  classroom: one(classroom, { fields: [assignment.classroomId], references: [classroom.id] }),
  personaVersion: one(personaVersion, { fields: [assignment.personaVersionId], references: [personaVersion.id] }),
}));
