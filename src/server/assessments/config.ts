import "server-only";
import { parseAssessmentRetentionDays } from "@/lib/assessment";

/**
 * Assessment import and the teacher's results dashboard. Off on every Vercel deployment until
 * ASSESSMENTS_ENABLED=1, so merging this code changes nothing in production. Locally it is on
 * (synthetic data only).
 */
export function assessmentsEnabled(): boolean {
  return process.env.ASSESSMENTS_ENABLED === "1" || !process.env.VERCEL;
}

/**
 * Whether assessment results may shape AI replies at all. Off on every Vercel deployment until
 * PERSONALIZATION_ENABLED=1, which needs consent, school authorization and a lawful basis first.
 * Even when on, a class and an assignment must each opt in.
 */
export function personalizationAllowed(): boolean {
  return assessmentsEnabled() && (process.env.PERSONALIZATION_ENABLED === "1" || !process.env.VERCEL);
}

/** Days results are kept after their assessment date, unless a class sets its own. */
export function defaultAssessmentRetentionDays(): number {
  return parseAssessmentRetentionDays(process.env.ASSESSMENT_RETENTION_DAYS);
}
