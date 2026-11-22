import "server-only";
import { DEFAULT_RETENTION_DAYS, parseRetentionDays } from "@/lib/privacy";
import { platformFeatureOn } from "@/server/platform-features";

/**
 * Platform gate for reading full student conversations: the admin's switch, on until turned off
 * (TRANSCRIPT_ACCESS_ENABLED=0 forces it off). Real students need an approved school privacy policy
 * and a lawful basis. Even with the gate open, each class needs an admin to switch it on.
 */
export async function transcriptAccessAllowed(): Promise<boolean> {
  return platformFeatureOn("transcriptAccess");
}

/** Days web robot conversations are kept after their last message, unless a class sets its own. */
export function defaultRetentionDays(): number {
  return parseRetentionDays(process.env.CONVERSATION_RETENTION_DAYS, DEFAULT_RETENTION_DAYS);
}

/** Days the physical robot keeps its (shared, device-level) conversation history. */
export function robotHistoryRetentionDays(): number {
  return parseRetentionDays(process.env.ROBOT_HISTORY_RETENTION_DAYS, DEFAULT_RETENTION_DAYS);
}

/**
 * Days web robot usage records (counts and token numbers per turn, no content) are kept, for
 * budgets and the usage view. 180 is a provisional development value (30-730).
 */
export function usageRetentionDays(): number {
  const days = Number(process.env.USAGE_RETENTION_DAYS);
  return Number.isInteger(days) && days >= 30 && days <= 730 ? days : 180;
}
