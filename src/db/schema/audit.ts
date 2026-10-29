import { index, jsonb, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

/**
 * Append-only record of important changes (who, what, when). A database trigger rejects
 * UPDATE and DELETE. `actorId` has no foreign key so the record outlives the account;
 * `details` holds ids, version numbers and changed field names, never student content.
 */
export const auditEvent = pgTable(
  "audit_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: text("actor_id").notNull(),
    action: varchar("action", { length: 64 }).notNull(),
    targetType: varchar("target_type", { length: 32 }).notNull(),
    targetId: text("target_id").notNull(),
    details: jsonb("details").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("audit_event_target_idx").on(table.targetType, table.targetId, table.createdAt),
    index("audit_event_actor_idx").on(table.actorId, table.createdAt),
  ],
);
