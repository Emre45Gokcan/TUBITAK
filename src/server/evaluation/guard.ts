// Checks that an evaluation report holds synthetic data only (Phase 8C). Pure.
//
// The evaluation never reads the database, so a real record can't get into a report by design.
// This is defence in depth: before a report is stored or shown, it is scanned for things that
// should never be in it. The dashboard additionally checks every id-like token against real
// accounts (see server/actions/research.ts).

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/u;
/** An 11-digit number not starting with 0 (the shape of a Turkish national id number). */
const NATIONAL_ID = /(?<![\p{L}\p{N}.,])[1-9]\d{10}(?![\p{L}\p{N}.,])/u;
/** Student ids in scenarios must be synthetic. */
const STUDENT_ID = /"(?:studentId|userId)"\s*:\s*"([^"]+)"/g;

export function syntheticReportProblems(serialized: string): string[] {
  const problems: string[] = [];
  if (EMAIL.test(serialized)) problems.push("e-posta adresine benzeyen bir değer var");
  if (NATIONAL_ID.test(serialized)) problems.push("T.C. kimlik numarasına benzeyen bir değer var");
  for (const match of serialized.matchAll(STUDENT_ID)) {
    if (!match[1].startsWith("sentetik-")) problems.push(`sentetik olmayan öğrenci kimliği: ${match[1].slice(0, 12)}…`);
  }
  return problems;
}

/** Tokens that could be real record ids (UUIDs and long random ids), for the database check. */
export function idLikeTokens(serialized: string): string[] {
  const tokens = serialized.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\b[A-Za-z0-9]{24,40}\b/g) ?? [];
  return [...new Set(tokens)];
}
