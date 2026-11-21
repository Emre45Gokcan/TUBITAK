// Summaries and support suggestions from recorded results. Pure and deterministic: no AI, no
// guessing. Every suggestion carries the results it is based on.
import {
  DEFAULT_SUPPORT_RULES,
  RESULT_RANGES,
  type ResultRange,
  type SupportRules,
  percentOf,
  resultRange,
  textKey,
} from "@/lib/assessment";

export type ResultRow = {
  id: string;
  studentId: string;
  studentName: string;
  title: string;
  subject: string;
  topic: string;
  score: number;
  maxScore: number;
  /** YYYY-MM-DD */
  date: string;
};

export type TopicSummary = {
  subject: string;
  topic: string;
  results: number;
  students: number;
  averagePercent: number;
  latestDate: string;
  ranges: Record<ResultRange, number>;
};

export type Suggestion = {
  scope: "student" | "class";
  subject: string;
  topic: string;
  student: { id: string; name: string } | null;
  /** Plain-language rule that fired, with the measured numbers. */
  reason: string;
  evidence: (ResultRow & { percent: number })[];
};

const topicId = (r: Pick<ResultRow, "subject" | "topic">) => `${r.subject}|${textKey(r.topic)}`;
const byDate = (a: ResultRow, b: ResultRow) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, "tr");
const average = (values: number[]) => Math.round((values.reduce((s, v) => s + v, 0) / values.length) * 10) / 10;
const withPercent = (r: ResultRow) => ({ ...r, percent: percentOf(r.score, r.maxScore) });

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = groups.get(k);
    if (list) list.push(item);
    else groups.set(k, [item]);
  }
  return groups;
}

/** Per subject and topic: how many results, from how many students, their average and spread. */
export function summarizeTopics(results: ResultRow[]): TopicSummary[] {
  return [...groupBy(results, topicId).values()]
    .map((rows) => {
      const sorted = [...rows].sort(byDate);
      const ranges = Object.fromEntries(RESULT_RANGES.map((r) => [r.label, 0])) as Record<ResultRange, number>;
      for (const r of rows) ranges[resultRange(percentOf(r.score, r.maxScore))]++;
      return {
        subject: rows[0].subject,
        topic: sorted[sorted.length - 1].topic,
        results: rows.length,
        students: new Set(rows.map((r) => r.studentId)).size,
        averagePercent: average(rows.map((r) => percentOf(r.score, r.maxScore))),
        latestDate: sorted[sorted.length - 1].date,
        ranges,
      };
    })
    .sort((a, b) => a.subject.localeCompare(b.subject) || a.topic.localeCompare(b.topic, "tr"));
}

/**
 * Where extra support may help, by the class's rules (DEFAULT_SUPPORT_RULES unless the teacher
 * tuned them). A single low result is never enough; the class rule looks at each student's latest
 * result only.
 */
export function supportSuggestions(results: ResultRow[], rules: SupportRules = DEFAULT_SUPPORT_RULES): Suggestion[] {
  const suggestions: Suggestion[] = [];

  for (const rows of groupBy(results, topicId).values()) {
    const latest = [...groupBy(rows, (r) => r.studentId).values()].map((list) => [...list].sort(byDate).at(-1)!);
    if (latest.length >= rules.classMinStudents) {
      const mean = average(latest.map((r) => percentOf(r.score, r.maxScore)));
      if (mean < rules.classBelowPercent) {
        suggestions.push({
          scope: "class",
          subject: rows[0].subject,
          topic: latest[0].topic,
          student: null,
          reason: `${latest.length} öğrencinin bu konudaki son sonuçlarının ortalaması %${mean} (kural: en az ${rules.classMinStudents} öğrenci ve ortalama %${rules.classBelowPercent} altı).`,
          evidence: latest.sort(byDate).map(withPercent),
        });
      }
    }
  }

  for (const rows of groupBy(results, (r) => `${r.studentId}|${topicId(r)}`).values()) {
    if (rows.length < rules.studentMinResults) continue;
    const sorted = [...rows].sort(byDate);
    const lastTwo = sorted.slice(-2).map(withPercent);
    if (lastTwo.every((r) => r.percent < rules.studentBelowPercent)) {
      suggestions.push({
        scope: "student",
        subject: sorted[0].subject,
        topic: sorted.at(-1)!.topic,
        student: { id: sorted[0].studentId, name: sorted[0].studentName },
        reason: `Son iki sonuç %${lastTwo[0].percent} ve %${lastTwo[1].percent} (kural: en az ${rules.studentMinResults} sonuç ve son ikisi %${rules.studentBelowPercent} altı).`,
        evidence: sorted.map(withPercent),
      });
    }
  }

  return suggestions.sort(
    (a, b) =>
      (a.scope === b.scope ? 0 : a.scope === "class" ? -1 : 1) ||
      a.subject.localeCompare(b.subject) ||
      a.topic.localeCompare(b.topic, "tr") ||
      (a.student?.name ?? "").localeCompare(b.student?.name ?? "", "tr"),
  );
}
