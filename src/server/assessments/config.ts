import "server-only";
import { parseAssessmentRetentionDays } from "@/lib/assessment";
import { platformFeatureOn } from "@/server/platform-features";

/**
 * Assessment import and the teacher's results dashboard. Admin platform switch, on until turned off
 * (ASSESSMENTS_ENABLED=0 forces it off on a deployment).
 */
export async function assessmentsEnabled(): Promise<boolean> {
  return platformFeatureOn("assessments");
}

/**
 * Whether assessment results may shape AI replies at all. Admin platform switch (on until turned
 * off; PERSONALIZATION_ENABLED=0 forces it off). Real students need consent, school authorization
 * and a lawful basis first. Even when on, a class and an assignment must each opt in.
 */
export async function personalizationAllowed(): Promise<boolean> {
  return (await assessmentsEnabled()) && (await platformFeatureOn("personalization"));
}

/** Days results are kept after their assessment date, unless a class sets its own. */
export function defaultAssessmentRetentionDays(): number {
  return parseAssessmentRetentionDays(process.env.ASSESSMENT_RETENTION_DAYS);
}
