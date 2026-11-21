// Draft recommendations for teachers (Phase 8B). Pure, deterministic, unit-tested.
//
// Built only from counts over the assignment's recent decision records and teacher reviews. Counts
// that concern students appear only when at least `minStudents` distinct students are involved, so
// no individual can be singled out; there are no names and no individual results. A draft never
// does anything: the teacher reads it and decides.
import { AGENT_STRATEGY_LABELS, type AgentStrategy, FALLBACK_LABELS, type FallbackReason } from "@/lib/agent";

export type DecisionStat = {
  studentId: string;
  outcome: "adapted" | "fallback";
  fallbackReason: string | null;
  strategy: string | null;
  rationale: string[];
  plan: { transition: string; signal: string } | null;
  review: { verdict: string; correctedStrategy: string | null } | null;
};

/** The smallest group of distinct current students a student-related count may describe. */
export const RECOMMENDATION_MIN_STUDENTS = 5;

export type DraftRecommendation = { kind: string; text: string; evidence: Record<string, number> };

const NOTE = " (Taslak öneri: hiçbir şey otomatik değiştirilmez; karar sizindir.)";

export function draftRecommendations(stats: DecisionStat[], minStudents: number): DraftRecommendation[] {
  const drafts: DraftRecommendation[] = [];
  const distinct = (filter: (s: DecisionStat) => boolean) => new Set(stats.filter(filter).map((s) => s.studentId)).size;

  const startedWithReview = distinct((s) => s.plan?.transition === "created" && s.rationale.includes("low_recent_results"));
  if (startedWithReview >= minStudents) {
    drafts.push({
      kind: "topic_review",
      text: `Bu ödevde en az ${startedWithReview} öğrencinin planı, bu konudaki son sonuçlar %60'ın altında olduğu için önkoşul tekrarıyla başladı. Derste konunun temelini kısaca tekrar etmek faydalı olabilir.${NOTE}`,
      evidence: { students: startedWithReview },
    });
  }

  const practiceWithoutQuiz = distinct((s) => s.plan?.signal === "asked_practice" && s.strategy !== "self_check");
  if (practiceWithoutQuiz >= minStudents) {
    drafts.push({
      kind: "practice_without_quiz",
      text: `${practiceWithoutQuiz} öğrenci kendini denemek istedi ama önerilecek açık bir mini değerlendirme yoktu ya da izin verilmemişti. Bu konu için bir mini değerlendirme yayımlamayı düşünebilirsiniz.${NOTE}`,
      evidence: { students: practiceWithoutQuiz },
    });
  }

  const fallbacks = stats.filter((s) => s.outcome === "fallback");
  if (stats.length >= 10 && fallbacks.length / stats.length > 0.3) {
    const counts = new Map<string, number>();
    for (const f of fallbacks) if (f.fallbackReason) counts.set(f.fallbackReason, (counts.get(f.fallbackReason) ?? 0) + 1);
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] as FallbackReason | undefined;
    const percent = Math.round((fallbacks.length / stats.length) * 100);
    drafts.push({
      kind: "high_fallback",
      text: `Ajan kararlarının %${percent}'i sabit personaya döndü${top ? ` (en sık neden: ${FALLBACK_LABELS[top]})` : ""}. Ajan ayarlarını ve bütçeleri gözden geçirmek isteyebilirsiniz.${NOTE}`,
      evidence: { decisions: stats.length, fallbacks: fallbacks.length },
    });
  }

  const corrections = new Map<string, number>();
  for (const s of stats) if (s.review?.verdict === "corrected" && s.review.correctedStrategy) corrections.set(s.review.correctedStrategy, (corrections.get(s.review.correctedStrategy) ?? 0) + 1);
  const [topCorrection, correctionCount] = [...corrections.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
  if (topCorrection && (correctionCount ?? 0) >= 3) {
    drafts.push({
      kind: "teacher_corrections",
      text: `Kararları ${correctionCount} kez “${AGENT_STRATEGY_LABELS[topCorrection as AgentStrategy] ?? topCorrection}” olarak düzelttiniz. İzin verilen stratejileri buna göre güncellemek isteyebilirsiniz; ajan stratejilerini ya da kurallarını kendisi değiştirmez.${NOTE}`,
      evidence: { corrections: correctionCount ?? 0 },
    });
  }

  const rejections = stats.filter((s) => s.review?.verdict === "rejected").length;
  if (rejections >= 3) {
    drafts.push({
      kind: "teacher_rejections",
      text: `${rejections} kararı reddettiniz. Bu ödevde ajanı kapatmak ya da ayarlarını sadeleştirmek isteyebilirsiniz.${NOTE}`,
      evidence: { rejections },
    });
  }
  return drafts;
}
