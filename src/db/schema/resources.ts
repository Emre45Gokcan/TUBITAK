// Teacher-owned learning resources and source-grounded answers (Phase 7B).
//
// Isolation is part of the schema: a resource belongs to exactly one class, and the composite
// foreign keys below make it impossible to link a chunk or an assignment to a resource of
// another class. Retrieval (server/resources/retrieve.ts) filters on the same columns again.
import {
  boolean,
  customType,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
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

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

export const resourceKind = pgEnum("resource_kind", ["pdf", "txt", "md"]);

/**
 * One uploaded file of one class (the class's teacher manages it). The bytes are in private object
 * storage under `storageKey` (server-chosen, never the file name); students never get the file or
 * a URL, only short excerpts of chunks the robot cited. Replacing the file keeps the id (so
 * assignment selections stay), bumps `version` and swaps the chunks; a trigger queues the old
 * object for deletion (drizzle/0011_teacher_resources.sql). Archived resources are never retrieved.
 */
export const learningResource = pgTable(
  "learning_resource",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    classroomId: uuid("classroom_id")
      .notNull()
      .references(() => classroom.id, { onDelete: "cascade" }),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Shown to students with citations; the teacher's own wording. */
    title: varchar("title", { length: 160 }).notNull(),
    kind: resourceKind("kind").notNull(),
    storageKey: text("storage_key").notNull().unique("learning_resource_storage_key_unique"),
    byteSize: integer("byte_size").notNull(),
    /** SHA-256 of the uploaded bytes. */
    contentHash: varchar("content_hash", { length: 64 }).notNull(),
    /** PDFs only. */
    pageCount: integer("page_count"),
    chunkCount: integer("chunk_count").notNull(),
    charCount: integer("char_count").notNull(),
    version: integer("version").default(1).notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("learning_resource_classroom_idx").on(table.classroomId, table.createdAt),
    // Target of the composite foreign keys (same class on both sides).
    unique("learning_resource_id_classroom_unique").on(table.id, table.classroomId),
  ],
);

/**
 * Searchable text of one resource. `tsv` holds Turkish-stemmed words and accent-folded words
 * (computed from text lowercased with Turkish rules by the app, so the database locale can't
 * get "I/ı" wrong). Chunks are never updated: a replacement deletes and re-inserts them.
 */
export const resourceChunk = pgTable(
  "resource_chunk",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    resourceId: uuid("resource_id").notNull(),
    classroomId: uuid("classroom_id").notNull(),
    ordinal: integer("ordinal").notNull(),
    /** PDF page (1-based); null for text and Markdown files. */
    page: integer("page"),
    /** Nearest Markdown heading; null otherwise. */
    heading: varchar("heading", { length: 200 }),
    content: text("content").notNull(),
    tsv: tsvector("tsv").notNull(),
  },
  (table) => [
    foreignKey({
      name: "resource_chunk_resource_fk",
      columns: [table.resourceId, table.classroomId],
      foreignColumns: [learningResource.id, learningResource.classroomId],
    }).onDelete("cascade"),
    unique("resource_chunk_resource_ordinal_unique").on(table.resourceId, table.ordinal),
    index("resource_chunk_classroom_idx").on(table.classroomId),
    index("resource_chunk_tsv_idx").using("gin", table.tsv),
  ],
);

/** Which resources an assignment's persona may use. Both sides must be in the same class. */
export const assignmentResource = pgTable(
  "assignment_resource",
  {
    assignmentId: uuid("assignment_id").notNull(),
    resourceId: uuid("resource_id").notNull(),
    classroomId: uuid("classroom_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ name: "assignment_resource_pk", columns: [table.assignmentId, table.resourceId] }),
    foreignKey({
      name: "assignment_resource_assignment_fk",
      columns: [table.assignmentId, table.classroomId],
      foreignColumns: [assignment.id, assignment.classroomId],
    }).onDelete("cascade"),
    foreignKey({
      name: "assignment_resource_resource_fk",
      columns: [table.resourceId, table.classroomId],
      foreignColumns: [learningResource.id, learningResource.classroomId],
    }).onDelete("cascade"),
    index("assignment_resource_resource_idx").on(table.resourceId),
  ],
);

/**
 * The chunks retrieved for one stored robot reply, and which of them the reply cited (validated
 * against what the server retrieved). Title and excerpt are snapshots, so the reply still shows
 * what it used after the file is replaced. Deleted with the message (retention, deletion requests)
 * and with the resource (a deleted resource leaves no excerpts behind). Teacher previews store none.
 */
export const messageSource = pgTable(
  "message_source",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    messageId: uuid("message_id")
      .notNull()
      .references(() => learningMessage.id, { onDelete: "cascade" }),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => learningResource.id, { onDelete: "cascade" }),
    /** "K1"…: the id the model saw. */
    label: varchar("label", { length: 8 }).notNull(),
    cited: boolean("cited").notNull(),
    resourceVersion: integer("resource_version").notNull(),
    title: varchar("title", { length: 160 }).notNull(),
    page: integer("page"),
    heading: varchar("heading", { length: 200 }),
    excerpt: varchar("excerpt", { length: 400 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("message_source_message_idx").on(table.messageId),
    index("message_source_resource_idx").on(table.resourceId, table.createdAt),
  ],
);
