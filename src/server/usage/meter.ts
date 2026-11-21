import "server-only";
import { and, count, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { classroom, usageEvent } from "@/db/schema";
import { istanbulDate } from "@/lib/analytics";
import { type UsageLimitKey, effectiveLimits, normalizeOverrides } from "@/lib/usage";
import type { CompanionAccess } from "@/server/companion/access";
import type { CompanionTalkResult } from "@/server/companion/talk";
import { RobotApiError } from "@/server/robot/errors";
import { getPlatformUsagePolicy } from "./policy";

/** What a turn will use, known before the AI is called. */
export type TurnKind = { voice: boolean; image: boolean };

const MESSAGES: Record<"student" | "class", string> = {
  student: "Bu sınıf için bugünkü robot kullanım hakkın doldu. Yarın tekrar deneyebilirsin.",
  class: "Sınıfın bugünkü robot kullanım hakkı doldu. Yarın tekrar deneyebilir ya da öğretmenine haber verebilirsin.",
};

/**
 * Records a turn before the AI is called and checks the class's daily budgets against it
 * (students only; teacher previews are recorded but have their own platform limits).
 * The class row is locked for the check, so concurrent turns can't slip past a budget.
 * Over budget: nothing is recorded and a 429 is thrown. Returns the event id to complete.
 */
export async function reserveUsage(
  access: CompanionAccess,
  turn: TurnKind & { assignmentId: string | null; model: string },
): Promise<string> {
  const day = istanbulDate(new Date());
  return db.transaction(async (tx) => {
    const student = access.purpose === "student";
    let limits = null;
    if (student) {
      const [room] = await tx
        .select({ usageLimits: classroom.usageLimits })
        .from(classroom)
        .where(eq(classroom.id, access.classroom.id))
        .for("update");
      limits = effectiveLimits(await getPlatformUsagePolicy(tx), normalizeOverrides(room?.usageLimits));
    }
    const [row] = await tx
      .insert(usageEvent)
      .values({
        userId: access.user.id,
        classroomId: access.classroom?.id ?? null,
        assignmentId: turn.assignmentId,
        purpose: access.purpose,
        day,
        voice: turn.voice,
        image: turn.image,
        model: turn.model,
      })
      .returning({ id: usageEvent.id });

    if (student && limits) {
      const mine = sql`${usageEvent.userId} = ${access.user.id}`;
      const [used] = await tx
        .select({
          classMessages: count(),
          classVoice: count(sql`case when ${usageEvent.voice} then 1 end`),
          classImages: count(sql`case when ${usageEvent.image} then 1 end`),
          studentMessages: count(sql`case when ${mine} then 1 end`),
          studentVoice: count(sql`case when ${mine} and ${usageEvent.voice} then 1 end`),
          studentImages: count(sql`case when ${mine} and ${usageEvent.image} then 1 end`),
        })
        .from(usageEvent)
        .where(and(eq(usageEvent.classroomId, access.classroom.id), eq(usageEvent.day, day), eq(usageEvent.purpose, "student")));
      const checks: [UsageLimitKey, number, "student" | "class", boolean][] = [
        ["studentMessagesPerDay", used.studentMessages, "student", true],
        ["classMessagesPerDay", used.classMessages, "class", true],
        ["studentVoicePerDay", used.studentVoice, "student", turn.voice],
        ["classVoicePerDay", used.classVoice, "class", turn.voice],
        ["studentImagesPerDay", used.studentImages, "student", turn.image],
        ["classImagesPerDay", used.classImages, "class", turn.image],
      ];
      // Counts include this turn (inserted above in the same transaction).
      const over = checks.find(([key, value, , applies]) => applies && value > limits[key]);
      if (over) throw new RobotApiError(429, "RATE_LIMITED", MESSAGES[over[2]]);
    }
    return row.id;
  });
}

/** The turn finished: store what was measured (tokens, recording length, spoken characters). */
export async function completeUsage(eventId: string, metering: CompanionTalkResult["metering"]) {
  await db
    .update(usageEvent)
    .set({
      status: "completed",
      model: metering.model,
      inputTokens: metering.tokens?.inputTokens ?? null,
      outputTokens: metering.tokens?.outputTokens ?? null,
      tokensMeasured: metering.tokens?.measured ?? false,
      recordingSeconds: metering.recordingSeconds,
      spokenChars: metering.spokenChars,
    })
    .where(eq(usageEvent.id, eventId));
}

/** The turn failed after it was recorded. It still counts toward budgets (it may have cost). */
export async function failUsage(eventId: string) {
  await db.update(usageEvent).set({ status: "failed" }).where(eq(usageEvent.id, eventId)).catch((error) => {
    console.error("[usage] could not mark a failed turn", error);
  });
}
