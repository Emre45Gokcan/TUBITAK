import { describe, expect, it } from "vitest";
import type { Cell, Sheet } from "./spreadsheet";
import { checkSheet } from "./validate";

const HEADER = ["student_id", "student_name", "assessment_title", "subject", "topic", "score", "max_score", "assessment_date"];
const roster = new Map([
  ["s-1", "Sentetik Ayşe"],
  ["s-2", "Sentetik Bora"],
]);
const options = { roster, today: "2026-11-10", oldest: "2025-11-10" };

const text = (value: string): Cell => (value === "" ? { kind: "empty" } : { kind: "string", value });
const sheet = (...rows: (string | Cell)[][]): Sheet => ({
  rows: [HEADER.map(text), ...rows.map((r) => r.map((c) => (typeof c === "string" ? text(c) : c)))],
  date1904: false,
});
const row = (overrides: Partial<Record<(typeof HEADER)[number], string | Cell>> = {}) =>
  HEADER.map((h) => overrides[h as keyof typeof overrides] ?? ({
    student_id: "s-1",
    student_name: "Sentetik Ayşe",
    assessment_title: "1. Yazılı",
    subject: "matematik",
    topic: "Eğim",
    score: "45",
    max_score: "100",
    assessment_date: "2026-10-12",
  } as Record<string, string>)[h]);

function ok(result: ReturnType<typeof checkSheet>) {
  if (!result.ok) throw new Error(result.message);
  return result;
}

describe("checkSheet", () => {
  it("accepts valid rows: subject names or codes, Turkish dates, Excel serial dates, decimal commas", () => {
    const result = ok(
      checkSheet(
        sheet(
          row(),
          row({ student_id: "s-2", student_name: "Sentetik Bora", subject: "Matematik", score: "72,5", assessment_date: "05.11.2026" }),
          row({ assessment_title: "Quiz", score: { kind: "number", value: 8 }, max_score: { kind: "number", value: 10 }, assessment_date: { kind: "number", value: 46300 } }),
          row({ student_id: "'s-2", student_name: "", subject: "Türk Dili ve Edebiyatı", topic: "  Şiir   bilgisi ", assessment_date: "1/9/2026" }),
        ),
        options,
      ),
    );
    expect(result.errors).toEqual([]);
    expect(result.rows.map((r) => [r.row, r.studentId, r.subject, r.topic, r.score, r.maxScore, r.date])).toEqual([
      [2, "s-1", "matematik", "Eğim", 45, 100, "2026-10-12"],
      [3, "s-2", "matematik", "Eğim", 72.5, 100, "2026-11-05"],
      [4, "s-1", "matematik", "Eğim", 8, 10, "2026-10-05"],
      [5, "s-2", "edebiyat", "Şiir bilgisi", 45, 100, "2026-09-01"],
    ]);
    expect(result.rows[0].key).toBe("matematik|eğim|1. yazılı|2026-10-12");
  });

  it("refuses files without the required columns, with repeated columns, or without data", () => {
    expect(checkSheet({ rows: [], date1904: false }, options)).toMatchObject({ ok: false, message: /başlık satırı/ });
    expect(checkSheet({ rows: [[text("student_id"), text("score")]], date1904: false }, options)).toMatchObject({
      ok: false,
      message: expect.stringMatching(/Eksik sütunlar: assessment_title, subject, topic, max_score, assessment_date/),
    });
    expect(checkSheet({ rows: [[...HEADER, "score"].map(text)], date1904: false }, options)).toMatchObject({
      ok: false,
      message: expect.stringMatching(/birden fazla/),
    });
    expect(checkSheet(sheet(row({}).map(() => "")), options)).toMatchObject({ ok: false, message: expect.stringMatching(/veri yok/) });
  });

  it("matches students by id only: unknown ids are errors, a different name is only a warning", () => {
    const result = ok(
      checkSheet(sheet(row({ student_id: "baska-sinif" }), row({ student_name: "Sentetik Bora" }), row({ student_id: "" })), options),
    );
    expect(result.rows.map((r) => r.studentId)).toEqual(["s-1"]);
    expect(result.errors).toEqual([
      { row: 2, column: "student_id", message: "Bu sınıfta bu kimlikle kayıtlı bir öğrenci yok." },
      { row: 4, column: "student_id", message: "Boş olamaz." },
    ]);
    expect(result.warnings).toEqual([expect.objectContaining({ row: 3, column: "student_name", message: expect.stringMatching(/yalnızca kimlikle/) })]);
  });

  it("checks scores, dates, subjects and text lengths, reporting each problem by row and column", () => {
    const result = ok(
      checkSheet(
        sheet(
          row({ score: "120" }),
          row({ score: "-1" }),
          row({ score: "33.333" }),
          row({ max_score: "0" }),
          row({ score: "otuz" }),
          row({ assessment_date: "31.02.2026" }),
          row({ assessment_date: "2026-12-01" }),
          row({ assessment_date: "2024-01-01" }),
          row({ subject: "uzay" }),
          row({ topic: "" }),
          row({ assessment_title: "x".repeat(161) }),
          row({ score: { kind: "formula" } }),
          row({ max_score: { kind: "error" } }),
        ),
        options,
      ),
    );
    expect(result.rows).toEqual([]);
    expect(result.errors.map((e) => [e.row, e.column, e.message])).toEqual([
      [2, "score", "En yüksek puandan büyük olamaz."],
      [3, "score", "Negatif olamaz."],
      [4, "score", "En fazla 2 ondalık basamak."],
      [5, "max_score", "0'dan büyük ve en fazla 10000 olmalı."],
      [6, "score", '"otuz" bir sayı değil.'],
      [7, "assessment_date", '"31.02.2026" geçerli bir tarih değil (GG.AA.YYYY veya YYYY-AA-GG).'],
      [8, "assessment_date", "Gelecekteki bir tarih olamaz."],
      [9, "assessment_date", "Saklama süresinin dışında kalan eski bir tarih."],
      [10, "subject", '"uzay" geçerli bir ders değil (ör. matematik, fizik).'],
      [11, "topic", "Boş olamaz."],
      [12, "assessment_title", "En fazla 160 karakter."],
      [13, "score", "Formül içeren hücre okunmaz; hücreye değeri yazın (Değerleri yapıştır)."],
      [14, "max_score", "Hücrede bir Excel hatası var."],
    ]);
  });

  it("keeps one of identical repeated rows and refuses conflicting repeats entirely", () => {
    const result = ok(
      checkSheet(
        sheet(
          row(),
          row({ topic: "eğim", assessment_title: "1. YAZILI" }),
          row({ student_id: "s-2", student_name: "Sentetik Bora", score: "50" }),
          row({ student_id: "s-2", student_name: "Sentetik Bora", score: "60" }),
        ),
        options,
      ),
    );
    expect(result.rows.map((r) => r.row)).toEqual([2]);
    expect(result.duplicates).toEqual([{ row: 3, message: "Satır 2 ile aynı; bir kez aktarılır." }]);
    expect(result.errors.map((e) => e.row)).toEqual([4, 5]);
  });

  it("ignores unknown columns with a warning and skips empty rows", () => {
    const withExtra: Sheet = {
      rows: [[...HEADER, "öğretmen notu"].map(text), [...row(), "gizli not"].map((c) => (typeof c === "string" ? text(c) : c)), []],
      date1904: false,
    };
    const result = ok(checkSheet(withExtra, options));
    expect(result.dataRows).toBe(1);
    expect(result.warnings[0]).toEqual({ row: 1, message: "Tanınmayan sütunlar yok sayıldı: öğretmen_notu." });
  });
});
