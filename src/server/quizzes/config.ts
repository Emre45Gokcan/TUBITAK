import "server-only";
import { parseQuizRetentionDays } from "@/lib/quiz";
import { platformFeatureOn } from "@/server/platform-features";

/**
 * Mini assessments. Admin platform switch, on until turned off (MINI_ASSESSMENTS_ENABLED=0 forces
 * it off on a deployment).
 */
export async function miniAssessmentsEnabled(): Promise<boolean> {
  return platformFeatureOn("miniAssessments");
}

/**
 * AI help for teachers in mini assessments (drafting questions, suggesting scores for written
 * answers). Admin platform switch (MINI_ASSESSMENT_AI_ENABLED=0 forces it off): suggesting scores
 * sends students' written answers (without names) to the AI provider, which the school's agreement
 * must cover.
 */
export async function quizAiEnabled(): Promise<boolean> {
  return (await miniAssessmentsEnabled()) && (await platformFeatureOn("miniAssessmentAi"));
}

/** Days submissions are kept after they were sent (provisional 90; separate from official records). */
export function quizRetentionDays(): number {
  return parseQuizRetentionDays(process.env.QUIZ_RETENTION_DAYS);
}
