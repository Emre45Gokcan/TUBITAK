import "server-only";
import { lt, sql } from "drizzle-orm";
import { after } from "next/server";
import { db } from "@/db";
import { companionAudio, robotAudio, robotMessage } from "@/db/schema";
import { SYSTEM_ACTOR, recordAudit } from "@/server/audit";
import { consumeRateLimit } from "@/server/rate-limit";
import { defaultRetentionDays, robotHistoryRetentionDays } from "./config";

export type CleanupResult = {
  learningSessions: number;
  companionAudio: number;
  robotAudio: number;
  robotMessages: number;
};

/**
 * Deletes everything past its retention period:
 * - web robot sessions whose last message is older than the class's retention (or the default);
 *   their messages, spoken replies and teacher reviews go with them (on delete cascade);
 * - expired spoken replies (web robot and physical robot);
 * - physical robot history older than ROBOT_HISTORY_RETENTION_DAYS.
 * Writes one audit event with the counts only.
 */
export async function runRetentionCleanup(): Promise<CleanupResult> {
  const sessionDays = defaultRetentionDays();
  const robotDays = robotHistoryRetentionDays();

  const result = await db.transaction(async (tx) => {
    const sessions = await tx.execute(sql`
      delete from learning_session s
      using classroom c
      where c.id = s.classroom_id
        and s.last_message_at < now() - make_interval(days => coalesce(c.retention_days, ${sessionDays})::int)
    `);
    const audio = await tx.delete(companionAudio).where(lt(companionAudio.expiresAt, sql`now()`)).returning({ id: companionAudio.id });
    const deviceAudio = await tx.delete(robotAudio).where(lt(robotAudio.expiresAt, sql`now()`)).returning({ id: robotAudio.id });
    const messages = await tx
      .delete(robotMessage)
      .where(lt(robotMessage.createdAt, sql`now() - make_interval(days => ${robotDays}::int)`))
      .returning({ id: robotMessage.id });
    const counts: CleanupResult = {
      learningSessions: sessions.rowCount ?? 0,
      companionAudio: audio.length,
      robotAudio: deviceAudio.length,
      robotMessages: messages.length,
    };
    await recordAudit(tx, {
      actorId: SYSTEM_ACTOR,
      action: "retention.cleanup",
      targetType: "system",
      targetId: "retention",
      details: { ...counts, sessionDays, robotDays },
    });
    return counts;
  });
  console.info(`[retention] ${JSON.stringify(result)}`);
  return result;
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
