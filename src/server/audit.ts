import "server-only";
import type { Db } from "@/db";
import { auditEvent } from "@/db/schema";

type Executor = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

export type AuditAction =
  | "persona.create"
  | "persona.update"
  | "persona.publish"
  | "persona.archive"
  | "persona.restore"
  | "classroom.ai_enabled"
  | "classroom.ai_disabled";

/**
 * Appends one audit event. Pass the transaction that makes the change, so the change and its
 * record are written together. Keep `details` to ids, version numbers and field names.
 */
export async function recordAudit(
  executor: Executor,
  event: {
    actorId: string;
    action: AuditAction;
    targetType: "persona" | "classroom";
    targetId: string;
    details?: Record<string, unknown>;
  },
) {
  await executor.insert(auditEvent).values({ ...event, details: event.details ?? {} });
}
