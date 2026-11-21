import "server-only";
import { parseQuizRetentionDays } from "@/lib/quiz";

/**
 * Mini assessments. Off on every Vercel deployment until MINI_ASSESSMENTS_ENABLED=1, so merging
 * this code changes nothing in production. Locally it is on (synthetic data only).
 */
export function miniAssessmentsEnabled(): boolean {
  return process.env.MINI_ASSESSMENTS_ENABLED === "1" || !process.env.VERCEL;
}

/**
 * AI help for teachers in mini assessments (drafting questions, suggesting scores for written
 * answers). Off on Vercel until MINI_ASSESSMENT_AI_ENABLED=1: suggesting scores sends students'
 * written answers (without names) to the AI provider, which the school's agreement must cover.
 */
export function quizAiEnabled(): boolean {
  return miniAssessmentsEnabled() && (process.env.MINI_ASSESSMENT_AI_ENABLED === "1" || !process.env.VERCEL);
}

/** Days submissions are kept after they were sent (provisional 90; separate from official records). */
export function quizRetentionDays(): number {
  return parseQuizRetentionDays(process.env.QUIZ_RETENTION_DAYS);
}
