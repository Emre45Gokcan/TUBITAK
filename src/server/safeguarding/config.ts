import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { platformSetting } from "@/db/schema";
import { type SafeguardingSettings, detectRisk, normalizeSafeguarding, safeReply } from "@/lib/safeguarding";

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export const SAFEGUARDING_KEY = "safeguarding";

export async function getSafeguardingSettings(executor: Executor = db): Promise<SafeguardingSettings> {
  const [row] = await executor.select({ value: platformSetting.value }).from(platformSetting).where(eq(platformSetting.key, SAFEGUARDING_KEY));
  return normalizeSafeguarding(row?.value);
}

/** The turn's safeguarding check (web robot only), or undefined when safe replies are switched off. */
export function safeguardFor(settings: SafeguardingSettings) {
  if (!settings.safeReplies) return undefined;
  return (text: string) => {
    const category = detectRisk(text);
    return category ? { category, reply: { text: safeReply(category, settings.review.enabled), emotion: "neutral" as const } } : null;
  };
}

export function isReviewer(settings: SafeguardingSettings, userId: string): boolean {
  return settings.review.enabled && settings.review.reviewerIds.includes(userId);
}
