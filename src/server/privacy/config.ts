import "server-only";
import { DEFAULT_RETENTION_DAYS, parseRetentionDays } from "@/lib/privacy";

/**
 * Platform gate for reading full student conversations. Off on every Vercel deployment until
 * TRANSCRIPT_ACCESS_ENABLED=1 is set, which should only happen with an approved school privacy
 * policy and a lawful basis. Even then each class needs an admin to switch it on. Locally (no
 * VERCEL variable) the gate is open so the synthetic test data can be used.
 */
export function transcriptAccessAllowed(): boolean {
  return process.env.TRANSCRIPT_ACCESS_ENABLED === "1" || !process.env.VERCEL;
}

/** Days web robot conversations are kept after their last message, unless a class sets its own. */
export function defaultRetentionDays(): number {
  return parseRetentionDays(process.env.CONVERSATION_RETENTION_DAYS, DEFAULT_RETENTION_DAYS);
}

/** Days the physical robot keeps its (shared, device-level) conversation history. */
export function robotHistoryRetentionDays(): number {
  return parseRetentionDays(process.env.ROBOT_HISTORY_RETENTION_DAYS, DEFAULT_RETENTION_DAYS);
}
