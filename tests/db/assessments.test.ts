import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { GET as template } from "@/app/api/ogretmen/siniflar/[id]/olcme/sablon/route";
import { GET as exportData } from "@/app/api/ogrenci/verilerim/route";
import { db } from "@/db";
import {
  assessmentCorrection,
  assessmentImport,
  assessmentRecord,
  auditEvent,
  classroom,
  deletionRequest,
  enrollment,
} from "@/db/schema";
import { istanbulDate } from "@/lib/analytics";
import {
  cancelAssessmentImportAction,
  confirmAssessmentImportAction,
  correctAssessmentAction,
  deleteAssessmentAction,
  previewAssessmentImportAction,
  revertAssessmentImportAction,
} from "@/server/actions/assessments";
import { completeDeletionRequestAction, createDeletionRequestAction, updateClassroomPrivacyAction } from "@/server/actions/privacy";
import { readCsv, readXlsx, writeXlsx } from "@/server/assessments/spreadsheet";
import { runRetentionCleanup } from "@/server/privacy/retention";
import { getAssessmentImport, getAssessmentOverview, getStudentAssessmentProfile } from "@/server/queries/assessments";
import { getMyDataOverview } from "@/server/queries/privacy";
import type { CurrentUser } from "@/server/session";
import { count, createClassroom, createUser, enroll, getRequest, params, redirectedTo, setPlatformFeature } from "./helpers";
import { signInAs } from "./session-mock";

afterEach(() => {
  signInAs(null);
  for (const key of ["VERCEL", "ASSESSMENTS_ENABLED", "ASSESSMENT_RETENTION_DAYS"]) delete process.env[key];
});

const HEADER = ["student_id", "student_name", "assessment_title", "subject", "topic", "score", "max_score", "assessment_date"];
const today = () => istanbulDate(new Date());
const daysBefore = (days: number) => istanbulDate(new Date(Date.now() - days * 86_400_000));

const form = (values: Record<string, string | File>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const csvFile = (rows: (string | number)[][], name = "sonuclar.csv") =>
  new File([[HEADER, ...rows].map((r) => r.join(";")).join("\r\n")], name, { type: "text/csv" });
const xlsxFile = (rows: (string | number)[][], name = "sonuclar.xlsx") =>
  new File([new Uint8Array(writeXlsx("Sonuçlar", [HEADER, ...rows]))], name);

/** A teacher's class with three students, another teacher's class, and a student outside both. */
async function scenario() {
  const teacher = await createUser("teacher");
  const otherTeacher = await createUser("teacher");
  const admin = await createUser("admin");
  const room = await createClassroom(teacher);
  const otherRoom = await createClassroom(otherTeacher);
  const [a, b, c, outsider] = [await createUser("student"), await createUser("student"), await createUser("student"), await createUser("student")];
  for (const s of [a, b, c]) await enroll(room.id, s);
  await enroll(otherRoom.id, outsider);
  return { teacher, otherTeacher, admin, room, otherRoom, a, b, c, outsider };
}
type Scenario = Awaited<ReturnType<typeof scenario>>;

const row = (student: CurrentUser, score: number, overrides: Partial<{ title: string; topic: string; date: string; subject: string; max: number }> = {}) => [
  student.id,
  student.name,
  overrides.title ?? "1. Yazılı",
  overrides.subject ?? "Matematik",
  overrides.topic ?? "Eğim",
  score,
  overrides.max ?? 100,
  overrides.date ?? daysBefore(10),
];

/** Upload as the teacher; returns the preview id (the action redirects to the preview page). */
async function preview(s: Scenario, file: File, who: CurrentUser = s.teacher, roomId = s.room.id) {
  signInAs(who);
  const target = await redirectedTo(previewAssessmentImportAction(roomId, {}, form({ file })));
  expect(target).toMatch(new RegExp(`^/ogretmen/siniflar/${roomId}/olcme/aktarim/[0-9a-f-]{36}$`));
  return target.split("/").pop()!;
}

async function importRows(s: Scenario, rows: (string | number)[][]) {
  const id = await preview(s, csvFile(rows));
  expect((await confirmAssessmentImportAction({}, form({ importId: id }))).success).toBeTruthy();
  return id;
}

describe("import preview and confirmation", () => {
  it("checks every row, stores nothing until the teacher confirms, then links results to the right students", async () => {
    const s = await scenario();
    const id = await preview(
      s,
      xlsxFile([
        row(s.a, 45),
        row(s.b, 72.5),
        row(s.outsider, 90),
        ["bilinmeyen-kimlik", "Kimse", "1. Yazılı", "Matematik", "Eğim", 50, 100, daysBefore(10)],
        row(s.c, 120),
        row(s.a, 45),
        row(s.c, 60, { date: "31.02.2026" }),
      ]),
    );
    expect(await count("assessment_record")).toBe(0);

    const view = await getAssessmentImport(s.room.id, id);
    expect(view.import).toMatchObject({ status: "preview", dataRows: 7, validRows: 2, errorRows: 4, fileName: "sonuclar.xlsx", fileType: "xlsx" });
    expect(view.preview!.rows.map((r) => [r.studentName, r.score, r.status])).toEqual([
      [s.a.name, 45, "new"],
      [s.b.name, 72.5, "new"],
    ]);
    expect(view.preview!.errors.map((e) => [e.row, e.column])).toEqual([
      [4, "student_id"],
      [5, "student_id"],
      [6, "score"],
      [8, "assessment_date"],
    ]);
    expect(view.preview!.duplicates).toEqual([{ row: 7, message: "Satır 2 ile aynı; bir kez aktarılır." }]);
    // The outsider's id belongs to another class: refused the same way as an unknown id.
    expect(view.preview!.errors[0].message).toBe(view.preview!.errors[1].message);

    const result = await confirmAssessmentImportAction({}, form({ importId: id }));
    expect(result.success).toMatch(/^2 sonuç eklendi/);
    const records = await db.select().from(assessmentRecord).orderBy(assessmentRecord.score);
    expect(records.map((r) => [r.studentId, r.classroomId, r.subject, r.topic, r.score, r.maxScore, r.importId])).toEqual([
      [s.a.id, s.room.id, "matematik", "Eğim", 45, 100, id],
      [s.b.id, s.room.id, "matematik", "Eğim", 72.5, 100, id],
    ]);
    const [done] = await db.select().from(assessmentImport).where(eq(assessmentImport.id, id));
    expect(done).toMatchObject({ status: "completed", preview: null, insertedCount: 2, skippedCount: 0 });

    // The audit log holds counts and ids only: no scores, names or file contents.
    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.action, "assessment.import"));
    expect(event.details).toEqual({ classroomId: s.room.id, inserted: 2, skipped: 0, errorRows: 4 });
    expect((await confirmAssessmentImportAction({}, form({ importId: id }))).error).toMatch(/zaten sonuçlandırıldı/);
  });

  it("re-importing the same file adds nothing; a different score for the same assessment is a conflict, never an overwrite", async () => {
    const s = await scenario();
    const rows = [row(s.a, 45), row(s.b, 70)];
    await importRows(s, rows);

    const again = await preview(s, csvFile(rows));
    const repeat = await getAssessmentImport(s.room.id, again);
    expect(repeat.sameFileImportedAt).toBeInstanceOf(Date);
    expect(repeat.preview!.rows.map((r) => r.status)).toEqual(["existing", "existing"]);
    expect((await confirmAssessmentImportAction({}, form({ importId: again }))).success).toMatch(/^0 sonuç eklendi; 2 satır/);

    const changed = await preview(s, csvFile([row(s.a, 95), row(s.c, 60)]));
    const conflict = await getAssessmentImport(s.room.id, changed);
    expect(conflict.preview!.rows.map((r) => r.status)).toEqual(["conflict", "new"]);
    await confirmAssessmentImportAction({}, form({ importId: changed }));
    const [aRecord] = await db.select().from(assessmentRecord).where(eq(assessmentRecord.studentId, s.a.id));
    expect(aRecord.score).toBe(45);
    expect(await count("assessment_record")).toBe(3);
  });

  it("only the class's own teacher can preview, view, confirm, cancel or revert", async () => {
    const s = await scenario();
    signInAs(s.otherTeacher);
    expect(await previewAssessmentImportAction(s.room.id, {}, form({ file: csvFile([row(s.a, 45)]) }))).toEqual({ error: "Sınıf bulunamadı." });

    const id = await preview(s, csvFile([row(s.a, 45)]));
    signInAs(s.otherTeacher);
    await expect(getAssessmentImport(s.room.id, id)).rejects.toThrow();
    await expect(getAssessmentImport(s.otherRoom.id, id)).rejects.toThrow();
    expect((await confirmAssessmentImportAction({}, form({ importId: id }))).error).toBe("Aktarım bulunamadı.");
    expect((await cancelAssessmentImportAction({}, form({ importId: id }))).error).toMatch(/bulunamadı/);
    expect(await count("assessment_record")).toBe(0);

    for (const who of [s.admin, s.a]) {
      signInAs(who);
      await expect(previewAssessmentImportAction(s.room.id, {}, form({ file: csvFile([row(s.a, 45)]) }))).rejects.toThrow(/REDIRECT/);
      await expect(confirmAssessmentImportAction({}, form({ importId: id }))).rejects.toThrow(/REDIRECT/);
      await expect(getAssessmentOverview(s.room.id)).rejects.toThrow(/REDIRECT/);
    }

    signInAs(s.teacher);
    await confirmAssessmentImportAction({}, form({ importId: id }));
    signInAs(s.otherTeacher);
    expect((await revertAssessmentImportAction({}, form({ importId: id }))).error).toMatch(/bulunamadı/);
    expect(await count("assessment_record")).toBe(1);
  });

  it("refuses unsupported, macro-enabled, oversized, empty and malformed files with a clear message", async () => {
    const s = await scenario();
    signInAs(s.teacher);
    const attempt = (file: File) => previewAssessmentImportAction(s.room.id, {}, form({ file }));
    expect((await attempt(new File(["x"], "sonuc.xlsm"))).error).toMatch(/Makro içeren/);
    expect((await attempt(new File(["x"], "sonuc.xls"))).error).toMatch(/eski Excel/);
    expect((await attempt(new File(["x"], "sonuc.pdf"))).error).toMatch(/Yalnızca \.xlsx ve UTF-8 \.csv/);
    expect((await attempt(new File([new Uint8Array(600 * 1024)], "buyuk.csv"))).error).toMatch(/512 KB/);
    expect((await attempt(new File([], "bos.csv"))).error).toBe("Bir dosya seçin.");
    expect((await attempt(new File(["bu bir excel değil"], "sahte.xlsx"))).error).toMatch(/geçerli bir \.xlsx/);
    expect((await attempt(new File([new Uint8Array([0x61, 0xfe, 0xff])], "latin.csv"))).error).toMatch(/UTF-8/);
    expect((await attempt(new File(["student_id;score\ns;1"], "eksik.csv"))).error).toMatch(/Eksik sütunlar/);
    expect(await count("assessment_import")).toBe(0);
  });

  it("is closed for archived classes, when an admin switches it off and when ASSESSMENTS_ENABLED=0", async () => {
    const s = await scenario();
    signInAs(s.teacher);
    await setPlatformFeature("assessments", false);
    expect((await previewAssessmentImportAction(s.room.id, {}, form({ file: csvFile([row(s.a, 45)]) }))).error).toMatch(/kullanıma açılmadı/);
    await setPlatformFeature("assessments", true);
    process.env.ASSESSMENTS_ENABLED = "0";
    expect((await previewAssessmentImportAction(s.room.id, {}, form({ file: csvFile([row(s.a, 45)]) }))).error).toMatch(/kullanıma açılmadı/);
    delete process.env.ASSESSMENTS_ENABLED;
    await db.update(classroom).set({ archivedAt: new Date() }).where(eq(classroom.id, s.room.id));
    expect((await previewAssessmentImportAction(s.room.id, {}, form({ file: csvFile([row(s.a, 45)]) }))).error).toMatch(/Arşivlenmiş/);
  });

  it("an expired preview can't be confirmed; a cancelled one keeps no rows; a student who left meanwhile is skipped", async () => {
    const s = await scenario();
    const expired = await preview(s, csvFile([row(s.a, 45)]));
    await db.update(assessmentImport).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(assessmentImport.id, expired));
    expect((await confirmAssessmentImportAction({}, form({ importId: expired }))).error).toMatch(/süresi doldu/);

    const cancelled = await preview(s, csvFile([row(s.a, 45)]));
    expect(await redirectedTo(cancelAssessmentImportAction({}, form({ importId: cancelled })))).toBe(`/ogretmen/siniflar/${s.room.id}/olcme`);
    const [row1] = await db.select().from(assessmentImport).where(eq(assessmentImport.id, cancelled));
    expect(row1).toMatchObject({ status: "cancelled", preview: null });

    const left = await preview(s, csvFile([row(s.a, 45), row(s.b, 50)]));
    await db.delete(enrollment).where(eq(enrollment.studentId, s.b.id));
    expect((await confirmAssessmentImportAction({}, form({ importId: left }))).success).toMatch(/^1 sonuç eklendi; 1 satır/);
    expect((await db.select().from(assessmentRecord)).map((r) => r.studentId)).toEqual([s.a.id]);
  });

  it("reverting an import deletes exactly what it added", async () => {
    const s = await scenario();
    await importRows(s, [row(s.a, 45)]);
    const second = await importRows(s, [row(s.a, 45), row(s.b, 70), row(s.c, 30, { topic: "Türev" })]);
    expect(await count("assessment_record")).toBe(3);
    expect((await revertAssessmentImportAction({}, form({ importId: second }))).success).toMatch(/2 sonuç silindi/);
    expect((await db.select().from(assessmentRecord)).map((r) => r.studentId)).toEqual([s.a.id]);
    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.action, "assessment.import_revert"));
    expect(event.details).toEqual({ classroomId: s.room.id, deleted: 2 });
    expect((await revertAssessmentImportAction({}, form({ importId: second }))).error).toBeTruthy();
  });
});

describe("corrections and deletion", () => {
  const correction = (values: Partial<Record<"title" | "topic" | "score" | "maxScore" | "date" | "reason", string>>) =>
    form({ title: "1. Yazılı", topic: "Eğim", score: "45", maxScore: "100", date: daysBefore(10), reason: "Kâğıt yeniden okundu", ...values });

  it("keeps before/after values and the reason with the record; the audit log only names fields", async () => {
    const s = await scenario();
    await importRows(s, [row(s.a, 45)]);
    const [record] = await db.select().from(assessmentRecord);
    signInAs(s.teacher);
    expect((await correctAssessmentAction(record.id, {}, correction({ score: "55,5" }))).success).toBeTruthy();

    const [updated] = await db.select().from(assessmentRecord);
    expect(updated).toMatchObject({ score: 55.5, revision: 2 });
    const [history] = await db.select().from(assessmentCorrection);
    expect(history).toMatchObject({ recordId: record.id, correctedById: s.teacher.id, changes: { score: { from: 45, to: 55.5 } }, reason: "Kâğıt yeniden okundu" });
    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.action, "assessment.correct"));
    expect(event.details).toEqual({ classroomId: s.room.id, fields: ["score"], revision: 2 });

    const profile = await getStudentAssessmentProfile(s.room.id, s.a.id);
    expect(profile.topics[0].records[0]).toMatchObject({ score: 55.5, revision: 2, fromImport: true, corrections: [expect.objectContaining({ reason: "Kâğıt yeniden okundu" })] });
  });

  it("refuses invalid corrections, clashes with another record, and other teachers", async () => {
    const s = await scenario();
    await importRows(s, [row(s.a, 45), row(s.a, 60, { title: "2. Yazılı" })]);
    const [first] = await db.select().from(assessmentRecord).where(eq(assessmentRecord.title, "1. Yazılı"));
    signInAs(s.teacher);
    expect((await correctAssessmentAction(first.id, {}, correction({ score: "101" }))).fieldErrors?.score).toBeTruthy();
    expect((await correctAssessmentAction(first.id, {}, correction({ reason: "" }))).fieldErrors?.reason).toBeTruthy();
    expect((await correctAssessmentAction(first.id, {}, correction({ date: "2999-01-01" }))).error).toMatch(/Gelecekteki/);
    expect((await correctAssessmentAction(first.id, {}, correction({}))).error).toBe("Değişiklik yok.");
    expect((await correctAssessmentAction(first.id, {}, correction({ title: "2. YAZILI" }))).error).toMatch(/başka bir kaydı var/);
    signInAs(s.otherTeacher);
    expect((await correctAssessmentAction(first.id, {}, correction({ score: "50" }))).error).toBe("Kayıt bulunamadı.");
    expect((await deleteAssessmentAction({}, form({ recordId: first.id }))).error).toBe("Kayıt bulunamadı.");
    expect(await count("assessment_correction")).toBe(0);
  });

  it("deletes one result with its history; a student who left can't be changed from the class any more", async () => {
    const s = await scenario();
    await importRows(s, [row(s.a, 45), row(s.b, 50)]);
    const [aRecord] = await db.select().from(assessmentRecord).where(eq(assessmentRecord.studentId, s.a.id));
    const [bRecord] = await db.select().from(assessmentRecord).where(eq(assessmentRecord.studentId, s.b.id));
    signInAs(s.teacher);
    await correctAssessmentAction(aRecord.id, {}, correction({ score: "46" }));
    expect((await deleteAssessmentAction({}, form({ recordId: aRecord.id }))).success).toBeTruthy();
    expect(await count("assessment_correction")).toBe(0);
    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.action, "assessment.delete"));
    expect(event).toMatchObject({ targetId: aRecord.id, details: { classroomId: s.room.id } });

    await db.delete(enrollment).where(eq(enrollment.studentId, s.b.id));
    expect((await deleteAssessmentAction({}, form({ recordId: bRecord.id }))).error).toBe("Kayıt bulunamadı.");
    await expect(getStudentAssessmentProfile(s.room.id, s.b.id)).rejects.toThrow();
    // Kept (not deleted because the student left), but no longer shown to the class's teacher.
    expect(await count("assessment_record")).toBe(1);
    expect((await getAssessmentOverview(s.room.id)).resultCount).toBe(0);
  });
});

describe("teacher dashboard", () => {
  it("summarises topics and suggests support only by the rule, with evidence", async () => {
    const s = await scenario();
    await importRows(s, [
      row(s.a, 40, { title: "Q1", date: daysBefore(30) }),
      row(s.a, 35, { title: "Q2", date: daysBefore(20) }),
      row(s.b, 20, { title: "Q2", date: daysBefore(20) }),
      row(s.c, 90, { title: "Q2", date: daysBefore(20), subject: "fizik", topic: "Işık" }),
    ]);
    signInAs(s.teacher);
    const data = await getAssessmentOverview(s.room.id);
    expect(data.topics.map((t) => [t.subject, t.topic, t.results, t.students])).toEqual([
      ["fizik", "Işık", 1, 1],
      ["matematik", "Eğim", 3, 2],
    ]);
    // a: two low results → suggestion; b: one low result → none; c: one high result → none.
    expect(data.suggestions.map((x) => [x.scope, x.student?.id, x.evidence.length])).toEqual([["student", s.a.id, 2]]);
    expect(data.students.map((x) => x.results).sort()).toEqual([1, 1, 2]);
    expect((await getAssessmentOverview(s.room.id, { subject: "fizik" })).resultCount).toBe(1);
  });
});

describe("template download", () => {
  const download = async (who: CurrentUser | null, roomId: string, format = "xlsx") => {
    signInAs(who);
    return template(getRequest(`/api/ogretmen/siniflar/${roomId}/olcme/sablon?format=${format}`), params({ id: roomId }));
  };

  it("lists the class's enrolled students with their ids, as .xlsx and as UTF-8 .csv", async () => {
    const s = await scenario();
    const xlsx = await download(s.teacher, s.room.id);
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers.get("content-disposition")).toMatch(/^attachment; filename="olcme-sablonu-\d{4}-\d{2}-\d{2}\.xlsx"$/);
    expect(xlsx.headers.get("cache-control")).toBe("private, no-store");
    const sheet = readXlsx(new Uint8Array(await xlsx.arrayBuffer()));
    expect(sheet.rows[0].map((c) => (c.kind === "string" ? c.value : ""))).toEqual(HEADER);
    const ids = sheet.rows.slice(1).map((r) => (r[0].kind === "string" ? r[0].value : ""));
    expect(ids.sort()).toEqual([s.a.id, s.b.id, s.c.id].sort());

    const csv = await download(s.teacher, s.room.id, "csv");
    expect(csv.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(readCsv(new Uint8Array(await csv.arrayBuffer())).rows).toHaveLength(4);
  });

  it("is not available to other teachers, students, admins or signed-out users", async () => {
    const s = await scenario();
    for (const who of [s.otherTeacher, s.a, s.admin]) expect((await download(who, s.room.id)).status).toBe(404);
    expect((await download(null, s.room.id)).status).toBe(401);
  });

  it("a filled-in template imports cleanly", async () => {
    const s = await scenario();
    const sheet = readXlsx(new Uint8Array(await (await download(s.teacher, s.room.id)).arrayBuffer()));
    const filled = sheet.rows.slice(1).map((r) => [
      r[0].kind === "string" ? r[0].value : "",
      r[1].kind === "string" ? r[1].value : "",
      "Deneme sınavı",
      "matematik",
      "Eğim",
      70,
      100,
      daysBefore(3),
    ]);
    const id = await preview(s, xlsxFile(filled));
    const view = await getAssessmentImport(s.room.id, id);
    expect([view.preview!.rows.length, view.preview!.errors.length, view.preview!.warnings.length]).toEqual([3, 0, 0]);
  });
});

describe("retention, export and deletion requests", () => {
  it("assessment retention is separate: the 30-day conversation period never deletes results", async () => {
    const s = await scenario();
    await importRows(s, [row(s.a, 45, { date: daysBefore(200) }), row(s.b, 50, { date: daysBefore(40) })]);
    await runRetentionCleanup();
    expect(await count("assessment_record")).toBe(2);

    // An admin sets a shorter assessment retention for this class (from the assessment date).
    signInAs(s.admin);
    const result = await updateClassroomPrivacyAction(
      s.room.id,
      {},
      form({ transcriptAccessBasis: "", retentionDays: "", assessmentRetentionDays: "100" }),
    );
    expect(result.success).toBeTruthy();
    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.action, "classroom.assessment_retention_changed"));
    expect(event.details).toEqual({ from: null, to: 100 });
    expect((await updateClassroomPrivacyAction(s.room.id, {}, form({ transcriptAccessBasis: "", retentionDays: "", assessmentRetentionDays: "10" }))).fieldErrors?.assessmentRetentionDays).toBeTruthy();

    const cleanup = await runRetentionCleanup();
    expect(cleanup.assessmentRecords).toBe(1);
    expect((await db.select().from(assessmentRecord)).map((r) => r.studentId)).toEqual([s.b.id]);
  });

  it("rows already outside retention are refused at import", async () => {
    const s = await scenario();
    process.env.ASSESSMENT_RETENTION_DAYS = "60";
    const id = await preview(s, csvFile([row(s.a, 45, { date: daysBefore(90) }), row(s.b, 50, { date: today() })]));
    const view = await getAssessmentImport(s.room.id, id);
    expect(view.preview!.errors).toEqual([expect.objectContaining({ row: 2, column: "assessment_date", message: expect.stringMatching(/Saklama süresinin dışında/) })]);
  });

  it("expired previews are cancelled and cleared by the cleanup", async () => {
    const s = await scenario();
    const id = await preview(s, csvFile([row(s.a, 45)]));
    await db.update(assessmentImport).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(assessmentImport.id, id));
    expect((await runRetentionCleanup()).assessmentImports).toBe(1);
    const [row1] = await db.select().from(assessmentImport);
    expect(row1).toMatchObject({ status: "cancelled", preview: null });
  });

  it("students see and export only their own results, also from classes they left", async () => {
    const s = await scenario();
    await importRows(s, [row(s.a, 45), row(s.b, 70)]);
    await db.delete(enrollment).where(eq(enrollment.studentId, s.a.id));
    signInAs(s.a);
    const mine = await getMyDataOverview();
    expect(mine.assessments.map((r) => [r.score, r.classroomName])).toEqual([[45, s.room.name]]);
    expect(mine.deletionScopes).toEqual([{ id: s.room.id, name: s.room.name }]);
    const body = await (await exportData(getRequest("/api/ogrenci/verilerim"))).json();
    expect(body.assessments).toEqual([
      expect.objectContaining({ classroom: s.room.name, assessment: "1. Yazılı", subject: "matematik", topic: "Eğim", score: 45, maxScore: 100 }),
    ]);
    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.action, "student_data.export"));
    expect(event.details).toEqual({ conversations: 0, images: 0, assessments: 1, quizAttempts: 0 });
  });

  it("a deletion request removes results only when the student included them", async () => {
    const s = await scenario();
    await importRows(s, [row(s.a, 45), row(s.b, 70)]);
    const complete = async () => {
      const [request] = await db.select().from(deletionRequest).where(eq(deletionRequest.status, "pending"));
      signInAs(s.admin);
      return completeDeletionRequestAction({}, form({ requestId: request.id }));
    };

    signInAs(s.a);
    expect((await createDeletionRequestAction({}, form({ scope: s.room.id }))).success).toBeTruthy();
    expect((await complete()).success).toMatch(/0 konuşma, 0 değerlendirme gönderimi silindi/);
    expect(await count("assessment_record")).toBe(2);

    signInAs(s.a);
    expect((await createDeletionRequestAction({}, form({ scope: "all", includeAssessments: "on" }))).success).toBeTruthy();
    expect((await complete()).success).toMatch(/0 konuşma, 0 değerlendirme gönderimi ve 1 ölçme sonucu silindi/);
    expect((await db.select().from(assessmentRecord)).map((r) => r.studentId)).toEqual([s.b.id]);
    const [done] = await db
      .select()
      .from(deletionRequest)
      .where(and(eq(deletionRequest.studentId, s.a.id), eq(deletionRequest.includeAssessments, true)));
    expect(done).toMatchObject({ status: "completed", deletedAssessments: 1 });
    const events = await db.select().from(auditEvent).where(eq(auditEvent.action, "deletion_request.complete"));
    expect(events.map((e) => e.details)).toContainEqual({ deletedSessions: 0, deletedImages: 0, deletedQuizAttempts: 0, deletedAssessments: 1 });
  });

  it("no grade, name or note ever reaches the audit log", async () => {
    const s = await scenario();
    const id = await importRows(s, [row(s.a, 45.25), row(s.b, 71.75)]);
    const [record] = await db.select().from(assessmentRecord).where(eq(assessmentRecord.studentId, s.a.id));
    signInAs(s.teacher);
    await correctAssessmentAction(record.id, {}, form({ title: "1. Yazılı", topic: "Eğim", score: "46.5", maxScore: "100", date: daysBefore(10), reason: "Gizli gerekçe metni" }));
    await revertAssessmentImportAction({}, form({ importId: id }));
    const dump = JSON.stringify(await db.select({ details: auditEvent.details }).from(auditEvent));
    for (const secret of ["45.25", "71.75", "46.5", "Gizli", s.a.name, s.b.name, "Eğim", "Yazılı"]) expect(dump).not.toContain(secret);
  });
});
