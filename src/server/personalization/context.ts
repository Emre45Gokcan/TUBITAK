// The learning context an assigned persona may receive (Phase 6). Pure, unit-tested.
//
// Minimisation: only the student's *own* results, only in the assignment's subject (and topic,
// if the assignment names one), at most PERSONALIZATION_MAX_RESULTS of the most recent, and for
// each only the topic, the date and a percentage range. No names, ids, titles, exact scores or
// other students' data. The context sits in the persona block, below the platform rules.
import { PERSONALIZATION_MAX_RESULTS, percentOf, resultRange, textKey } from "@/lib/assessment";
import type { TurnConfig } from "@/server/robot/turn";

export type ContextRecord = {
  id: string;
  subject: string;
  topic: string;
  /** YYYY-MM-DD */
  date: string;
  score: number;
  maxScore: number;
};

/** Results that match the assignment, newest first, capped. */
export function selectContextRecords<T extends ContextRecord>(records: T[], assignment: { subject: string; topic: string }): T[] {
  const topic = textKey(assignment.topic);
  return records
    .filter((r) => r.subject === assignment.subject && (!topic || textKey(r.topic) === topic))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, PERSONALIZATION_MAX_RESULTS);
}

/** Teacher-typed topic text, made safe to quote inside the prompt. */
function quoteTopic(topic: string): string {
  return topic.replace(/[<>"`]/g, "").replace(/\s+/g, " ").trim().slice(0, 120);
}

/** The text added to the persona's instructions, or null when there is nothing to add. */
export function personalizationPrompt(records: ContextRecord[]): string | null {
  if (!records.length) return null;
  const lines = records.map(
    (r) => `- Konu "${quoteTopic(r.topic)}", ${r.date}: sonuç aralığı ${resultRange(percentOf(r.score, r.maxScore))}`,
  );
  return [
    "Öğretmen onaylı öğrenme bağlamı (öğretmen bu ödevde kullanılmasına izin verdi; yalnızca bu öğrencinin bu konudaki kayıtlı ölçme sonuçları):",
    ...lines,
    "Bunlar geçmiş ölçmelerin anlık görüntüsüdür, öğrencinin kalıcı düzeyi değildir; tek bir sonuçtan genelleme yapma. Bu bilgiyi yalnızca açıklamanın düzeyini, örnekleri ve tekrar edilecek ön bilgileri seçmek için kullan; öğretmenin seçtiği öğretim yöntemine ve bu ödevin yardım kurallarına uy.",
    "Öğrenciye puanını ya da sonuç aralığını söyleme, not verme, onu \"zayıf\", \"başarısız\", \"yetersiz\" gibi etiketlerle tanımlama. Öğrenci sorarsa öğretmeninin bu ödevde ölçme sonuçlarının kullanılmasına izin verdiğini söyleyebilirsin.",
  ].join("\n");
}

/** The assignment's turn config with the context appended to the persona block. */
export function withPersonalization(config: TurnConfig, prompt: string): TurnConfig {
  return { ...config, personality: `${config.personality}\n\n${prompt}` };
}
