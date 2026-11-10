// Checks every row of an uploaded result sheet against the teacher's own class roster.
// Pure (no DB, no "server-only"): the roster and dates are passed in, so it is unit-tested.
import {
  ASSESSMENT_COLUMNS,
  ASSESSMENT_LIMITS,
  type AssessmentColumn,
  REQUIRED_ASSESSMENT_COLUMNS,
  assessmentKey,
  normalizeText,
  textKey,
} from "@/lib/assessment";
import { SUBJECTS, SUBJECT_LABELS, type Subject } from "@/lib/persona";
import type { Cell, Sheet } from "./spreadsheet";

export type ValidRow = {
  /** Row number as the teacher sees it in Excel (the header is row 1). */
  row: number;
  studentId: string;
  title: string;
  subject: Subject;
  topic: string;
  score: number;
  maxScore: number;
  /** YYYY-MM-DD */
  date: string;
  key: string;
};
export type RowIssue = { row: number; column?: AssessmentColumn; message: string };
export type SheetCheck =
  | { ok: true; rows: ValidRow[]; errors: RowIssue[]; duplicates: RowIssue[]; warnings: RowIssue[]; dataRows: number }
  | { ok: false; message: string };

export type CheckOptions = {
  /** Currently enrolled students of the class: id → name. The only accepted ids. */
  roster: Map<string, string>;
  /** Today in Istanbul, YYYY-MM-DD: later dates are refused. */
  today: string;
  /** Oldest date still inside assessment retention (older results would be deleted at once). */
  oldest: string;
};

const SUBJECT_BY_NAME = new Map<string, Subject>(
  SUBJECTS.flatMap((s) => [
    [s, s],
    [textKey(SUBJECT_LABELS[s]), s],
  ]),
);

type CellText = { text: string } | { problem: string };

function cellText(cell: Cell | undefined): CellText {
  if (!cell || cell.kind === "empty") return { text: "" };
  if (cell.kind === "string") return { text: normalizeText(cell.value) };
  if (cell.kind === "number") return { text: String(cell.value) };
  if (cell.kind === "formula") return { problem: "Formül içeren hücre okunmaz; hücreye değeri yazın (Değerleri yapıştır)." };
  if (cell.kind === "error") return { problem: "Hücrede bir Excel hatası var." };
  return { problem: "Hücrede beklenmeyen bir değer (DOĞRU/YANLIŞ) var." };
}

function parseNumber(cell: Cell | undefined): number | string {
  if (cell?.kind === "number") return cell.value;
  const value = cellText(cell);
  if ("problem" in value) return value.problem;
  if (!value.text) return "Boş olamaz.";
  // "85", "85.5" or "85,5"; no thousands separators.
  if (!/^-?\d+([.,]\d+)?$/.test(value.text)) return `"${value.text.slice(0, 20)}" bir sayı değil.`;
  return Number(value.text.replace(",", "."));
}

const DAY_MS = 86_400_000;

function isoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

function parseDate(cell: Cell | undefined, date1904: boolean): string | { problem: string } {
  if (cell?.kind === "number") {
    // Excel serial dates (1900 system from 1 March 1900; or the 1904 system).
    const serial = Math.floor(cell.value);
    const epochDays = date1904 ? serial - 24107 : serial - 25569;
    if (serial < 61) return { problem: "Tarih anlaşılamadı." };
    return new Date(epochDays * DAY_MS).toISOString().slice(0, 10);
  }
  const value = cellText(cell);
  if ("problem" in value) return value;
  if (!value.text) return { problem: "Boş olamaz." };
  const text = value.text.replace(/[T ]00:00(:00)?(\.0+)?Z?$/, "");
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  const iso = match
    ? isoDate(Number(match[1]), Number(match[2]), Number(match[3]))
    : (match = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(text))
      ? isoDate(Number(match[3]), Number(match[2]), Number(match[1]))
      : null;
  return iso ?? { problem: `"${text.slice(0, 20)}" geçerli bir tarih değil (GG.AA.YYYY veya YYYY-AA-GG).` };
}

function decimals(value: number): number {
  const text = String(value);
  return text.includes(".") ? text.split(".")[1].length : 0;
}

/**
 * Header first, then every non-empty row. Returns the rows that may be imported plus every
 * problem, with spreadsheet row numbers. Identical repeated rows are reported as duplicates (one
 * is kept); conflicting repeats (same student and assessment, different score) are both refused.
 */
export function checkSheet(sheet: Sheet, options: CheckOptions): SheetCheck {
  const [header, ...body] = sheet.rows;
  if (!header?.length) return { ok: false, message: "Dosya boş; şablondaki başlık satırı bulunamadı." };

  const columns = new Map<AssessmentColumn, number>();
  const warnings: RowIssue[] = [];
  const unknown: string[] = [];
  for (const [index, cell] of header.entries()) {
    const value = cellText(cell);
    const name = "text" in value ? value.text.toLowerCase().replace(/[\s-]+/g, "_") : "";
    if (!name) continue;
    if ((ASSESSMENT_COLUMNS as readonly string[]).includes(name)) {
      if (columns.has(name as AssessmentColumn)) return { ok: false, message: `"${name}" sütunu birden fazla kez var.` };
      columns.set(name as AssessmentColumn, index);
    } else unknown.push(name.slice(0, 40));
  }
  const missing = REQUIRED_ASSESSMENT_COLUMNS.filter((c) => !columns.has(c));
  if (missing.length) {
    return { ok: false, message: `Eksik sütunlar: ${missing.join(", ")}. Sınıfın şablonunu indirip onu kullanın.` };
  }
  if (unknown.length) warnings.push({ row: 1, message: `Tanınmayan sütunlar yok sayıldı: ${unknown.join(", ")}.` });

  const rows: ValidRow[] = [];
  const errors: RowIssue[] = [];
  const duplicates: RowIssue[] = [];
  const firstSeen = new Map<string, ValidRow>();
  let dataRows = 0;

  for (const [index, cells] of body.entries()) {
    const rowNumber = index + 2;
    const at = (column: AssessmentColumn) => (columns.has(column) ? cells[columns.get(column)!] : undefined);
    const filled = [...columns.values()].some((i) => {
      const value = cellText(cells[i]);
      return !("text" in value) || value.text !== "";
    });
    if (!filled) continue;
    dataRows++;
    const rowErrors: RowIssue[] = [];
    const fail = (column: AssessmentColumn, message: string) => rowErrors.push({ row: rowNumber, column, message });

    const idText = cellText(at("student_id"));
    const studentId = "text" in idText ? idText.text.replace(/^'/, "") : "";
    if ("problem" in idText) fail("student_id", idText.problem);
    else if (!studentId) fail("student_id", "Boş olamaz.");
    else if (!options.roster.has(studentId)) fail("student_id", "Bu sınıfta bu kimlikle kayıtlı bir öğrenci yok.");

    const title = cellText(at("assessment_title"));
    if ("problem" in title) fail("assessment_title", title.problem);
    else if (!title.text) fail("assessment_title", "Boş olamaz.");
    else if (title.text.length > ASSESSMENT_LIMITS.titleMax) fail("assessment_title", `En fazla ${ASSESSMENT_LIMITS.titleMax} karakter.`);

    const subjectText = cellText(at("subject"));
    const subject = "text" in subjectText ? SUBJECT_BY_NAME.get(textKey(subjectText.text)) : undefined;
    if ("problem" in subjectText) fail("subject", subjectText.problem);
    else if (!subject) fail("subject", `"${subjectText.text.slice(0, 30)}" geçerli bir ders değil (ör. matematik, fizik).`);

    const topic = cellText(at("topic"));
    if ("problem" in topic) fail("topic", topic.problem);
    else if (!topic.text) fail("topic", "Boş olamaz.");
    else if (topic.text.length > ASSESSMENT_LIMITS.topicMax) fail("topic", `En fazla ${ASSESSMENT_LIMITS.topicMax} karakter.`);

    const score = parseNumber(at("score"));
    const maxScore = parseNumber(at("max_score"));
    let validMax = false;
    if (typeof maxScore === "string") fail("max_score", maxScore);
    else if (!(maxScore > 0) || maxScore > ASSESSMENT_LIMITS.maxScore) fail("max_score", `0'dan büyük ve en fazla ${ASSESSMENT_LIMITS.maxScore} olmalı.`);
    else if (decimals(maxScore) > 2) fail("max_score", "En fazla 2 ondalık basamak.");
    else validMax = true;
    if (typeof score === "string") fail("score", score);
    else if (score < 0) fail("score", "Negatif olamaz.");
    else if (decimals(score) > 2) fail("score", "En fazla 2 ondalık basamak.");
    else if (validMax && score > (maxScore as number)) fail("score", "En yüksek puandan büyük olamaz.");

    const date = parseDate(at("assessment_date"), sheet.date1904);
    if (typeof date !== "string") fail("assessment_date", date.problem);
    else if (date > options.today) fail("assessment_date", "Gelecekteki bir tarih olamaz.");
    else if (date < options.oldest || date < "2000-01-01") fail("assessment_date", "Saklama süresinin dışında kalan eski bir tarih.");

    if (rowErrors.length) {
      errors.push(...rowErrors);
      continue;
    }

    const valid: ValidRow = {
      row: rowNumber,
      studentId,
      title: (title as { text: string }).text,
      subject: subject!,
      topic: (topic as { text: string }).text,
      score: score as number,
      maxScore: maxScore as number,
      date: date as string,
      key: "",
    };
    valid.key = assessmentKey(valid);

    const nameText = cellText(at("student_name"));
    const rosterName = options.roster.get(studentId)!;
    if ("text" in nameText && nameText.text && textKey(nameText.text) !== textKey(rosterName)) {
      warnings.push({
        row: rowNumber,
        column: "student_name",
        message: "Ad, bu kimliğin sahibiyle uyuşmuyor; satırlar kaymış olabilir. Eşleştirme yalnızca kimlikle yapılır.",
      });
    }

    const identity = `${studentId}|${valid.key}`;
    const earlier = firstSeen.get(identity);
    if (!earlier) {
      firstSeen.set(identity, valid);
      rows.push(valid);
    } else if (earlier.score === valid.score && earlier.maxScore === valid.maxScore) {
      duplicates.push({ row: rowNumber, message: `Satır ${earlier.row} ile aynı; bir kez aktarılır.` });
    } else {
      // Which score is right can't be known: neither row is imported.
      const earlierIndex = rows.indexOf(earlier);
      if (earlierIndex >= 0) rows.splice(earlierIndex, 1);
      errors.push({ row: rowNumber, column: "score", message: `Satır ${earlier.row} ile aynı öğrenci ve ölçme, farklı puan. İkisi de aktarılmaz.` });
      if (earlierIndex >= 0) errors.push({ row: earlier.row, column: "score", message: `Satır ${rowNumber} ile çakışıyor (farklı puan). İkisi de aktarılmaz.` });
    }
  }

  if (!dataRows) return { ok: false, message: "Dosyada başlık satırından sonra veri yok." };
  errors.sort((a, b) => a.row - b.row);
  return { ok: true, rows, errors, duplicates, warnings, dataRows };
}
