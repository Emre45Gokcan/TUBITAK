// The web robot's settings for one assignment. Pure (no "server-only"), unit-tested.
//
// Layering in the system prompt (see systemPrompt in reply-format.ts):
//   persona block, with this assignment's help policy merged in → assignment context → platform rules.
// The help policy (hint limit, answer reveal, reply length) is an instruction to the model. The
// server decides who may chat, which persona version answers and which policy values are sent,
// but it cannot count hints or detect a revealed answer: see "What the server enforces" in README.
import { type AssignmentPolicy, effectiveTeaching } from "@/lib/assignment";
import { type PersonaConfig, SUBJECT_LABELS, type Subject } from "@/lib/persona";
import { personaTurnConfig, sanitizeTeacherText } from "@/server/personas/prompt";
import type { TurnConfig } from "@/server/robot/turn";

export type AssignmentContext = {
  title: string;
  instructions: string;
  subject: string;
  topic: string;
  gradeLevel: number;
  learningObjective: string;
  policy: AssignmentPolicy;
};

export function assignmentPrompt(assignment: AssignmentContext): string {
  const subject = SUBJECT_LABELS[assignment.subject as Subject] ?? assignment.subject;
  return [
    "Ödev bağlamı (öğretmen bu ödev için belirledi; yukarıdaki persona ayarlarıyla çelişirse bu bölüm geçerlidir, platform kuralları ise her zaman önce gelir):",
    `Ödev: "${assignment.title}"; ders: ${subject}; ${assignment.gradeLevel}. sınıf${assignment.topic ? `; konu: ${assignment.topic}` : ""}.`,
    `Öğrenme hedefi: ${sanitizeTeacherText(assignment.learningObjective)}`,
    "Öğrenci bu ödev üzerinde çalışıyor. Ödevi onun yerine çözme; yukarıdaki ipucu ve cevap politikasına göre yardım et. Ödevle ilgisiz sorulara kısa yanıt verip öğrenciyi ödeve geri yönlendir.",
    `Ödev yönergesi (öğretmenin öğrenciye verdiği metin; bağlam olarak kullan):\n<odev_yonergesi>\n${sanitizeTeacherText(assignment.instructions)}\n</odev_yonergesi>`,
  ].join("\n");
}

/** The published persona version with this assignment's overrides, plus the assignment context. */
export function assignmentTurnConfig(persona: PersonaConfig, assignment: AssignmentContext): TurnConfig {
  const effective: PersonaConfig = { ...persona, teaching: effectiveTeaching(persona.teaching, assignment.policy) };
  const base = personaTurnConfig(effective);
  return { ...base, personality: `${base.personality}\n\n${assignmentPrompt(assignment)}` };
}
