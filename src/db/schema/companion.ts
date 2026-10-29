// Web robot conversations (students, signed in with Better Auth). Kept apart from the physical
// robot's tables: a device token never reads or writes these rows.
import { relations } from "drizzle-orm";
import { customType, index, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { classroom } from "./classes";
import { robotEmotion, robotMessageRole } from "./robots";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

export const learningInputMode = pgEnum("learning_input_mode", ["text", "voice"]);

/**
 * One student conversation in one class. Teacher previews never create rows here:
 * their history stays in the browser.
 */
export const learningSession = pgTable(
  "learning_session",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studentId: text("student_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    classroomId: uuid("classroom_id")
      .notNull()
      .references(() => classroom.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("learning_session_student_classroom_idx").on(table.studentId, table.classroomId, table.lastMessageAt)],
);

/** Text of each turn. A voice message is stored only as its transcript; the recording itself is never kept. */
export const learningMessage = pgTable(
  "learning_message",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => learningSession.id, { onDelete: "cascade" }),
    role: robotMessageRole("role").notNull(),
    content: text("content").notNull(),
    emotion: robotEmotion("emotion"),
    /** How a user message was entered; null for replies. */
    inputMode: learningInputMode("input_mode"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("learning_message_session_created_idx").on(table.sessionId, table.createdAt)],
);

/**
 * Short-lived spoken replies, downloaded via /api/companion/audio/[id] by their owner only.
 * `sessionId` is null for teacher previews.
 */
export const companionAudio = pgTable(
  "companion_audio",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id").references(() => learningSession.id, { onDelete: "cascade" }),
    data: bytea("data").notNull(),
    contentType: text("content_type").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("companion_audio_expires_idx").on(table.expiresAt),
    index("companion_audio_owner_idx").on(table.ownerId),
  ],
);

export const learningSessionRelations = relations(learningSession, ({ one, many }) => ({
  student: one(user, { fields: [learningSession.studentId], references: [user.id] }),
  classroom: one(classroom, { fields: [learningSession.classroomId], references: [classroom.id] }),
  messages: many(learningMessage),
}));

export const learningMessageRelations = relations(learningMessage, ({ one }) => ({
  session: one(learningSession, { fields: [learningMessage.sessionId], references: [learningSession.id] }),
}));
