// Safeguarding (Phase 8B). A record exists only when the school has configured and approved a
// review procedure (admin setting); otherwise risky messages get the fixed safe reply and nothing
// else is stored. Records hold the category, not the message; a designated reviewer can open the
// message under the procedure (each view audited). Deleted with the message.
import { index, pgEnum, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { classroom } from "./classes";
import { learningMessage } from "./companion";

export const safeguardingStatus = pgEnum("safeguarding_status", ["open", "reviewed"]);

export const safeguardingEvent = pgTable(
  "safeguarding_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    messageId: uuid("message_id")
      .notNull()
      .unique("safeguarding_event_message_unique")
      .references(() => learningMessage.id, { onDelete: "cascade" }),
    classroomId: uuid("classroom_id")
      .notNull()
      .references(() => classroom.id, { onDelete: "cascade" }),
    studentId: text("student_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    category: varchar("category", { length: 32 }).notNull(),
    status: safeguardingStatus("status").default("open").notNull(),
    reviewedById: text("reviewed_by_id").references(() => user.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    /** A fixed outcome code (see SAFEGUARDING_OUTCOMES); free-text notes stay in the school's own records. */
    outcome: varchar("outcome", { length: 32 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("safeguarding_event_status_idx").on(table.status, table.createdAt)],
);
