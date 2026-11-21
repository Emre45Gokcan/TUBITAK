// Teacher-owned pedagogical personas (Phase 2). The config shape is `PersonaConfig` in
// src/lib/persona.ts and is validated with Zod before every write.
import { relations } from "drizzle-orm";
import { index, integer, jsonb, pgTable, text, timestamp, unique, uuid, varchar } from "drizzle-orm/pg-core";
// Relative import: drizzle-kit loads schema files without the "@/" path alias.
import type { PersonaConfig } from "../../lib/persona";
import { user } from "./auth";

/**
 * A persona and its editable draft. Status is derived: archived (archivedAt set),
 * published (has versions), otherwise draft. The latest version is the published one.
 */
export const persona = pgTable(
  "persona",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Restrict: like classrooms, a teacher who owns personas can't be hard-deleted by accident.
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    /** Copied from the draft for lists and sorting. */
    name: varchar("name", { length: 60 }).notNull(),
    draft: jsonb("draft").$type<PersonaConfig>().notNull(),
    /** Incremented on every draft save; detects concurrent edits and unpublished changes. */
    revision: integer("revision").default(1).notNull(),
    /** Draft revision of the latest published version (null: never published). */
    publishedRevision: integer("published_revision"),
    /** Where the persona came from: "template:<key>" or "persona:<id>". */
    copiedFrom: varchar("copied_from", { length: 80 }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("persona_owner_idx").on(table.ownerId, table.updatedAt)],
);

/**
 * A published snapshot. Rows are immutable: a database trigger rejects UPDATE and DELETE
 * (drizzle/0005_immutable_history.sql), so a version that is in use never changes silently.
 */
export const personaVersion = pgTable(
  "persona_version",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    personaId: uuid("persona_id")
      .notNull()
      .references(() => persona.id, { onDelete: "restrict" }),
    version: integer("version").notNull(),
    config: jsonb("config").$type<PersonaConfig>().notNull(),
    createdById: text("created_by_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [unique("persona_version_persona_version_unique").on(table.personaId, table.version)],
);

export const personaRelations = relations(persona, ({ one, many }) => ({
  owner: one(user, { fields: [persona.ownerId], references: [user.id] }),
  versions: many(personaVersion),
}));

export const personaVersionRelations = relations(personaVersion, ({ one }) => ({
  persona: one(persona, { fields: [personaVersion.personaId], references: [persona.id] }),
}));
