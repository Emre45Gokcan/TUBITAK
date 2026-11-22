import "server-only";
import type { Db } from "@/db";
import { auditEvent } from "@/db/schema";
import { auditDetailsProblem } from "./audit-details";

type Executor = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

export type AuditAction =
  | "persona.create"
  | "persona.update"
  | "persona.publish"
  | "persona.archive"
  | "persona.restore"
  | "classroom.ai_enabled"
  | "classroom.ai_disabled"
  | "classroom.general_chat_enabled"
  | "classroom.general_chat_disabled"
  | "classroom.transcript_access_enabled"
  | "classroom.transcript_access_disabled"
  | "classroom.retention_changed"
  | "classroom.assessment_retention_changed"
  | "classroom.personalization_enabled"
  | "classroom.personalization_disabled"
  | "assessment.import"
  | "assessment.import_cancel"
  | "assessment.import_revert"
  | "assessment.correct"
  | "assessment.delete"
  | "assignment.chat_enabled"
  | "assignment.chat_disabled"
  | "classroom.usage_limits_changed"
  | "classroom.support_rules_changed"
  | "usage_limit_request.create"
  | "usage_limit_request.approve"
  | "usage_limit_request.reject"
  | "platform.usage_policy_changed"
  | "resource.upload"
  | "resource.replace"
  | "resource.rename"
  | "resource.archive"
  | "resource.restore"
  | "resource.delete"
  | "platform.agentic_changed"
  | "classroom.agent_enabled"
  | "classroom.agent_disabled"
  | "assignment.agent_disabled"
  | "agent_decision.review"
  | "agent_recommendation.draft"
  | "agent_recommendation.resolve"
  | "platform.safeguarding_changed"
  | "platform.feature_changed"
  | "safeguarding_event.view"
  | "safeguarding_event.review"
  | "research_access.grant"
  | "research_access.revoke"
  | "evaluation_run.create"
  | "evaluation_run.delete"
  | "evaluation_run.download"
  | "quiz.create"
  | "quiz.update"
  | "quiz.ai_draft"
  | "quiz.publish"
  | "quiz.archive"
  | "quiz.restore"
  | "quiz.results_released"
  | "quiz.results_hidden"
  | "quiz_attempt.ai_suggest"
  | "quiz_attempt.review"
  | "assignment.create"
  | "assignment.update"
  | "assignment.publish"
  | "assignment.archive"
  | "assignment.restore"
  | "transcript.view"
  | "transcript.image_view"
  | "response.review"
  | "student_data.export"
  | "deletion_request.create"
  | "deletion_request.complete"
  | "deletion_request.reject"
  | "retention.cleanup";

export type AuditTarget =
  | "persona"
  | "classroom"
  | "assignment"
  | "learning_session"
  | "learning_message"
  | "student_image"
  | "assessment_import"
  | "assessment_record"
  | "usage_limit_request"
  | "platform"
  | "learning_resource"
  | "quiz"
  | "quiz_attempt"
  | "agent_decision"
  | "safeguarding_event"
  | "research_access"
  | "evaluation_run"
  | "deletion_request"
  | "student_data"
  | "system";

/** Actor id for automatic jobs (retention cleanup). */
export const SYSTEM_ACTOR = "system";

/**
 * Appends one audit event. Pass the transaction that makes the change, so the change and its
 * record are written together. Audit rows are immutable, so `details` may only hold ids, counts,
 * enum values and field names (checked here): never conversation text, names or e-mail addresses.
 */
export async function recordAudit(
  executor: Executor,
  event: {
    actorId: string;
    action: AuditAction;
    targetType: AuditTarget;
    targetId: string;
    details?: Record<string, unknown>;
  },
) {
  const problem = auditDetailsProblem(event.details ?? {});
  if (problem) throw new Error(`Refusing to write audit event ${event.action}: ${problem}`);
  await executor.insert(auditEvent).values({ ...event, details: event.details ?? {} });
}
