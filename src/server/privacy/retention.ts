import "server-only";
import { lt, sql } from "drizzle-orm";
import { after } from "next/server";
import { db } from "@/db";
import { companionAudio, robotAudio, robotMessage } from "@/db/schema";
import { defaultAssessmentRetentionDays } from "@/server/assessments/config";
import { SYSTEM_ACTOR, recordAudit } from "@/server/audit";
import { processStorageDeletions, queueOrphanedImages } from "@/server/images/lifecycle";
import { consumeRateLimit } from "@/server/rate-limit";
import { quizRetentionDays } from "@/server/quizzes/config";
import { queueOrphanedResources } from "@/server/resources/service";
import { defaultRetentionDays, robotHistoryRetentionDays, usageRetentionDays } from "./config";

export type CleanupResult = {
  learningSessions: number;
  /** Photo records removed with expired conversations. */
  studentImages: number;
  companionAudio: number;
  robotAudio: number;
  robotMessages: number;
  /** Assessment results past their own retention (separate from conversations). */
  assessmentRecords: number;
  /** Import previews that expired unconfirmed (cancelled, rows cleared) and old import history. */
  assessmentImports: number;
  /** Usage records (counts only) older than USAGE_RETENTION_DAYS. */
  usageEvents: number;
  /** Mini assessment submissions (with their answers) older than QUIZ_RETENTION_DAYS. */
  quizAttempts: number;
  /** Teachers' draft agent recommendations (counts-based text) older than the conversation period. */
  agentRecommendations: number;
  /**
   * Stored objects (photos and teachers' resource files) deleted from storage in this run,
   * deletions left to retry, and objects without a record queued by the daily orphan sweep.
   */
  storage: { deleted: number; failed: number; orphansQueued: number };
};

/**
 * Deletes everything past its retention period:
 * - web robot sessions whose last message is older than the class's retention (or the default);
 *   their messages, photos, spoken replies, teacher reviews and cited-source records go with them
 *   (on delete cascade);
 * - then the stored photo objects queued for deletion (by this run or earlier ones, failed
 *   attempts included), and once a day, stored objects that no record refers to;
 * - expired spoken replies (web robot and physical robot);
 * - physical robot history older than ROBOT_HISTORY_RETENTION_DAYS;
 * - assessment results older (by assessment date) than the class's assessment retention or
 *   ASSESSMENT_RETENTION_DAYS (never the conversation period); unconfirmed import previews past
 *   their expiry (cancelled, their rows cleared) and import history older than that retention;
 * - usage records (counts and token numbers, no content) older than USAGE_RETENTION_DAYS;
 * - mini assessment submissions older than QUIZ_RETENTION_DAYS (formative data, by submission
 *   date; official assessment records keep their own retention above);
 * - agent records (Phase 8B): decisions, their teacher reviews, session plans and safeguarding
 *   events go with their conversations (cascade); teachers' draft recommendations are deleted
 *   after the class's conversation period.
 * Writes one audit event with the counts only.
 */
export async function runRetentionCleanup(): Promise<CleanupResult> {
  const sessionDays = defaultRetentionDays();
  const robotDays = robotHistoryRetentionDays();
  const assessmentDays = defaultAssessmentRetentionDays();
  const usageDays = usageRetentionDays();
  const quizDays = quizRetentionDays();

  const expired = sql`
    select s.id from learning_session s join classroom c on c.id = s.classroom_id
    where s.last_message_at < now() - make_interval(days => coalesce(c.retention_days, ${sessionDays})::int)`;
  const result = await db.transaction(async (tx) => {
    // Photos first, only to count them; the delete trigger queues their stored objects.
    const images = await tx.execute(sql`
      delete from student_image i using learning_message m
      where m.id = i.message_id and m.session_id in (${expired})
    `);
    const sessions = await tx.execute(sql`delete from learning_session where id in (${expired})`);
    const audio = await tx.delete(companionAudio).where(lt(companionAudio.expiresAt, sql`now()`)).returning({ id: companionAudio.id });
    const deviceAudio = await tx.delete(robotAudio).where(lt(robotAudio.expiresAt, sql`now()`)).returning({ id: robotAudio.id });
    const messages = await tx
      .delete(robotMessage)
      .where(lt(robotMessage.createdAt, sql`now() - make_interval(days => ${robotDays}::int)`))
      .returning({ id: robotMessage.id });
    const assessments = await tx.execute(sql`
      delete from assessment_record r
      using classroom c
      where c.id = r.classroom_id
        and r.assessment_date < (now() at time zone 'Europe/Istanbul')::date - coalesce(c.assessment_retention_days, ${assessmentDays})::int
    `);
    const expiredPreviews = await tx.execute(sql`
      update assessment_import set status = 'cancelled', preview = null
      where status = 'preview' and expires_at < now()
    `);
    const oldImports = await tx.execute(sql`
      delete from assessment_import i
      using classroom c
      where c.id = i.classroom_id
        and i.status <> 'preview'
        and i.created_at < now() - make_interval(days => coalesce(c.assessment_retention_days, ${assessmentDays})::int)
    `);
    const usage = await tx.execute(sql`
      delete from usage_event where day < (now() at time zone 'Europe/Istanbul')::date - ${usageDays}::int
    `);
    const quizAttempts = await tx.execute(sql`
      delete from quiz_attempt where submitted_at < now() - make_interval(days => ${quizDays}::int)
    `);
    const recommendations = await tx.execute(sql`
      delete from agent_recommendation r
      using classroom c
      where c.id = r.classroom_id
        and r.created_at < now() - make_interval(days => coalesce(c.retention_days, ${sessionDays})::int)
    `);
    const counts = {
      learningSessions: sessions.rowCount ?? 0,
      studentImages: images.rowCount ?? 0,
      companionAudio: audio.length,
      robotAudio: deviceAudio.length,
      robotMessages: messages.length,
      assessmentRecords: assessments.rowCount ?? 0,
      assessmentImports: (expiredPreviews.rowCount ?? 0) + (oldImports.rowCount ?? 0),
      usageEvents: usage.rowCount ?? 0,
      quizAttempts: quizAttempts.rowCount ?? 0,
      agentRecommendations: recommendations.rowCount ?? 0,
    };
    await recordAudit(tx, {
      actorId: SYSTEM_ACTOR,
      action: "retention.cleanup",
      targetType: "system",
      targetId: "retention",
      details: { ...counts, sessionDays, robotDays, assessmentDays, usageDays, quizDays },
    });
    return counts;
  });
  const storage = await cleanImageStorage();
  console.info(`[retention] ${JSON.stringify({ ...result, storage })}`);
  return { ...result, storage };
}

/**
 * Deletes queued objects (photos, replaced or deleted resource files); once a day also queues
 * stored objects that no record refers to. Errors are logged, never thrown: the queue keeps
 * everything that still has to be deleted.
 */
export async function cleanImageStorage(): Promise<CleanupResult["storage"]> {
  const storage = { deleted: 0, failed: 0, orphansQueued: 0 };
  try {
    if (await consumeRateLimit("maintenance:image-orphans", 1, 86_400)) {
      storage.orphansQueued = (await queueOrphanedImages()) + (await queueOrphanedResources());
    }
    Object.assign(storage, await processStorageDeletions());
  } catch (error) {
    console.error("[retention] photo storage cleanup failed; will retry", error);
  }
  return storage;
}

/**
 * Runs the cleanup at most once an hour, after the current response is sent. Called from normal
 * traffic (web robot turns) so retention works without a scheduler; /api/cron/retention can add
 * a daily schedule on top.
 */
export function scheduleRetentionCleanup() {
  try {
    after(async () => {
      try {
        if (await consumeRateLimit("maintenance:retention", 1, 3600)) await runRetentionCleanup();
      } catch (error) {
        console.error("[retention] cleanup failed", error);
      }
    });
  } catch {
    // Outside a Next.js request (scripts, tests): nothing to schedule.
  }
}
