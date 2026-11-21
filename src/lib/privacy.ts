// Retention and privacy constants shared by the dashboard, settings and cleanup. Client-safe.

/** Provisional development default, not a legal requirement: set the real value with the school. */
export const DEFAULT_RETENTION_DAYS = 30;
export const MIN_RETENTION_DAYS = 1;
export const MAX_RETENTION_DAYS = 365;

/** A days value from an environment variable or form; anything invalid falls back. */
export function parseRetentionDays(value: string | undefined | null, fallback = DEFAULT_RETENTION_DAYS): number {
  const days = Number(value);
  return Number.isInteger(days) && days >= MIN_RETENTION_DAYS && days <= MAX_RETENTION_DAYS ? days : fallback;
}

export const REVIEW_VERDICTS = ["needs_review", "incorrect", "helpful"] as const;
export type ReviewVerdict = (typeof REVIEW_VERDICTS)[number];
export const REVIEW_LABELS: Record<ReviewVerdict, string> = {
  needs_review: "İncele",
  incorrect: "Yanlış",
  helpful: "Yararlı",
};
