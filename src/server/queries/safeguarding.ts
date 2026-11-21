import "server-only";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db } from "@/db";
import { classroom, learningMessage, safeguardingEvent, user } from "@/db/schema";
import { uuidSchema } from "@/lib/validation";
import { recordAudit } from "@/server/audit";
import { defaultRetentionDays } from "@/server/privacy/config";
import { getSafeguardingSettings, isReviewer } from "@/server/safeguarding/config";
import { requireRole } from "@/server/session";

/**
 * The safeguarding page: settings (any admin) and, for designated reviewers only while review is
 * enabled, the list of recorded events (category, class, student, date; never message text here).
 */
export async function getSafeguardingAdministration() {
  const admin = await requireRole("admin");
  const settings = await getSafeguardingSettings();
  const admins = await db
    .select({ id: user.id, name: user.name })
    .from(user)
    .where(and(eq(user.role, "admin"), eq(user.status, "active")))
    .orderBy(asc(user.name));
  const reviewer = isReviewer(settings, admin.id);
  const events = reviewer
    ? await db
        .select({
          id: safeguardingEvent.id,
          category: safeguardingEvent.category,
          status: safeguardingEvent.status,
          outcome: safeguardingEvent.outcome,
          createdAt: safeguardingEvent.createdAt,
          classroomName: classroom.name,
          studentName: user.name,
        })
        .from(safeguardingEvent)
        .innerJoin(classroom, eq(classroom.id, safeguardingEvent.classroomId))
        .innerJoin(user, eq(user.id, safeguardingEvent.studentId))
        .orderBy(sql`${safeguardingEvent.status} = 'reviewed'`, desc(safeguardingEvent.createdAt))
        .limit(100)
    : [];
  return { settings, admins, reviewer, events, retentionDays: defaultRetentionDays() };
}

/**
 * One event for a designated reviewer: the flagged message and the fixed reply it got, nothing
 * else of the conversation. Each view is audited (ids only).
 */
export async function getSafeguardingEvent(eventId: string) {
  const admin = await requireRole("admin");
  if (!uuidSchema.safeParse(eventId).success) notFound();
  const settings = await getSafeguardingSettings();
  if (!isReviewer(settings, admin.id)) return { allowed: false as const };
  const [row] = await db
    .select({
      id: safeguardingEvent.id,
      category: safeguardingEvent.category,
      status: safeguardingEvent.status,
      outcome: safeguardingEvent.outcome,
      reviewedAt: safeguardingEvent.reviewedAt,
      createdAt: safeguardingEvent.createdAt,
      classroomId: safeguardingEvent.classroomId,
      classroomName: classroom.name,
      studentName: user.name,
      messageId: learningMessage.id,
      sessionId: learningMessage.sessionId,
      content: learningMessage.content,
      messageAt: learningMessage.createdAt,
    })
    .from(safeguardingEvent)
    .innerJoin(classroom, eq(classroom.id, safeguardingEvent.classroomId))
    .innerJoin(user, eq(user.id, safeguardingEvent.studentId))
    .innerJoin(learningMessage, eq(learningMessage.id, safeguardingEvent.messageId))
    .where(eq(safeguardingEvent.id, eventId));
  if (!row) notFound();
  // The fixed reply stored right after the message (same session).
  const [reply] = await db
    .select({ content: learningMessage.content })
    .from(learningMessage)
    .where(and(eq(learningMessage.sessionId, row.sessionId), eq(learningMessage.role, "assistant"), eq(learningMessage.supportMode, "safeguard"), sql`${learningMessage.createdAt} > ${row.messageAt}`))
    .orderBy(asc(learningMessage.createdAt))
    .limit(1);
  await recordAudit(db, {
    actorId: admin.id,
    action: "safeguarding_event.view",
    targetType: "safeguarding_event",
    targetId: row.id,
    details: { classroomId: row.classroomId, category: row.category },
  });
  return {
    allowed: true as const,
    event: {
      id: row.id,
      category: row.category,
      status: row.status,
      outcome: row.outcome,
      reviewedAt: row.reviewedAt,
      createdAt: row.createdAt,
      classroomName: row.classroomName,
      studentName: row.studentName,
      content: row.content,
      reply: reply?.content ?? null,
    },
  };
}
