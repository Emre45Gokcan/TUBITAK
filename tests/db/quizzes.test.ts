// Phase 7C: mini assessments. Synthetic students and mock AI only.
import { and, eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as exportData } from "@/app/api/ogrenci/verilerim/route";
import { db } from "@/db";
import {
  assessmentRecord,
  assignment,
  auditEvent,
  deletionRequest,
  enrollment,
  quiz,
  quizAttempt,
  quizResponse,
  quizVersion,
  usageEvent,
} from "@/db/schema";
import { assessmentKey } from "@/lib/assessment";
import { completeDeletionRequestAction, createDeletionRequestAction } from "@/server/actions/privacy";
import {
  approveQuizItemAction,
  createQuizAction,
  draftQuizItemsAction,
  publishQuizAction,
  requestScoreSuggestionsAction,
  reviewQuizAttemptAction,
  saveQuizItemAction,
  setQuizArchivedAction,
  setQuizResultsReleasedAction,
  submitQuizAction,
  updateQuizMetaAction,
} from "@/server/actions/quizzes";
import { runRetentionCleanup } from "@/server/privacy/retention";
import { getAttemptForReview, getStudentQuiz, getTeacherQuiz, listStudentQuizzes, listTeacherQuizzes } from "@/server/queries/quizzes";
import type { CurrentUser } from "@/server/session";
import { count, createClassroom, createPublishedPersona, createUser, daysAgo, enroll, getRequest, redirectedTo } from "./helpers";
import { signInAs } from "./session-mock";

afterEach(() => {
  vi.restoreAllMocks();
  signInAs(null);
  for (const key of ["VERCEL", "MINI_ASSESSMENTS_ENABLED", "MINI_ASSESSMENT_AI_ENABLED"]) delete process.env[key];
});

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

const META = {
  title: "Sentetik mini değerlendirme: kırılma",
  learningObjective: "Kırılmayı ışık hızındaki değişimle açıklar.",
  topic: "Kırılma",
  subject: "fizik",
  gradeLevel: "10",
  maxAttempts: "1",
  releaseMode: "on_scoring",
  reviewPolicy: "answers",
  assignmentId: "",
};
const MC = {
  type: "multiple_choice",
  prompt: "Kırılma indisi neyi gösterir?",
  option1: "Işığın boşluktaki hızının ortamdaki hızına oranını",
  option2: "Işığın rengini",
  option3: "Merceğin kalınlığını",
  correct: "1",
  points: "2",
  explanation: "GIZLI-ACIKLAMA: n = c / v",
};
const SHORT = {
  type: "short_answer",
  prompt: "Snell yasasını yaz ve terimleri açıkla.",
  criteria: "2 | GIZLI-OLCUT formülü doğru yazar\n1 | Terimleri açıklar",
  modelAnswer: "GIZLI-ORNEK n1 sin a1 = n2 sin a2",
};
const TEACH = {
  type: "teach_back",
  prompt: "Kırılmayı bir arkadaşına anlatır gibi açıkla.",
  criteria: "3 | ACIK-OLCUT hız değişimini anlatır",
  criteriaVisible: "on",
  modelAnswer: "GIZLI-ORNEK-2",
};

async function revisionOf(quizId: string) {
  const [row] = await db.select({ revision: quiz.draftRevision }).from(quiz).where(eq(quiz.id, quizId));
  return row.revision;
}

async function createQuiz(teacher: CurrentUser, classroomId: string, meta: Partial<typeof META> = {}) {
  signInAs(teacher);
  const path = await redirectedTo(createQuizAction(classroomId, {}, form({ ...META, ...meta })));
  return path.split("/").pop()!;
}

async function addItem(teacher: CurrentUser, quizId: string, values: Record<string, string>) {
  signInAs(teacher);
  const result = await saveQuizItemAction(quizId, await revisionOf(quizId), {}, form(values));
  expect(result.error).toBeUndefined();
}

async function publish(teacher: CurrentUser, quizId: string) {
  signInAs(teacher);
  return publishQuizAction({}, form({ quizId, revision: String(await revisionOf(quizId)) }));
}

/** A published quiz with the given items (all three types by default). */
async function publishedQuiz(teacher: CurrentUser, classroomId: string, items = [MC, SHORT, TEACH], meta: Partial<typeof META> = {}) {
  const quizId = await createQuiz(teacher, classroomId, meta);
  for (const item of items) await addItem(teacher, quizId, item);
  expect((await publish(teacher, quizId)).success).toBeTruthy();
  return quizId;
}

async function currentVersion(quizId: string) {
  const [row] = await db.select({ id: quiz.currentVersionId }).from(quiz).where(eq(quiz.id, quizId));
  return row.id!;
}

async function itemIds(quizId: string) {
  const [row] = await db.select({ content: quizVersion.content }).from(quizVersion).where(eq(quizVersion.id, await currentVersion(quizId)));
  return row.content.items.map((i) => i.id);
}

/** A student's submission; `answers` by item index (choice "o1"… or text). */
async function submit(student: CurrentUser, quizId: string, answers: Record<number, string>, extra: Record<string, string> = {}) {
  signInAs(student);
  const ids = await itemIds(quizId);
  const fields: Record<string, string> = { versionId: await currentVersion(quizId), ...extra };
  for (const [index, value] of Object.entries(answers)) fields[`answer.${ids[Number(index)]}`] = value;
  try {
    const result = await submitQuizAction(quizId, {}, form(fields));
    return { error: result.error ?? null };
  } catch (error) {
    const digest = (error as { digest?: string }).digest ?? "";
    if (digest.startsWith("NEXT_REDIRECT")) return { error: null };
    throw error;
  }
}

async function attemptOf(student: CurrentUser, quizId: string) {
  const [row] = await db.select().from(quizAttempt).where(and(eq(quizAttempt.quizId, quizId), eq(quizAttempt.studentId, student.id)));
  return row;
}

async function scenario() {
  const teacher = await createUser("teacher");
  const otherTeacher = await createUser("teacher");
  const admin = await createUser("admin");
  const room = await createClassroom(teacher);
  const otherRoom = await createClassroom(otherTeacher);
  const a = await createUser("student");
  const b = await createUser("student");
  const outsider = await createUser("student");
  await enroll(room.id, a);
  await enroll(room.id, b);
  await enroll(otherRoom.id, outsider);
  const { versionIds } = await createPublishedPersona(teacher);
  const other = await createPublishedPersona(otherTeacher);
  const values = (classroomId: string, by: CurrentUser, versionId: string) => ({
    classroomId,
    createdById: by.id,
    title: "Sentetik ödev",
    instructions: "Kırılmayı çalış.",
    subject: "fizik",
    topic: "Kırılma",
    gradeLevel: 10,
    learningObjective: "Kırılmayı açıklar.",
    personaVersionId: versionId,
    policy: { hintLimit: null, answerPolicy: null, responseLength: null },
    publishedAt: new Date(),
  });
  const [task] = await db.insert(assignment).values(values(room.id, teacher, versionIds[0])).returning();
  const [otherTask] = await db.insert(assignment).values(values(otherRoom.id, otherTeacher, other.versionIds[0])).returning();
  return { teacher, otherTeacher, admin, room, otherRoom, a, b, outsider, task, otherTask };
}

describe("creating and publishing", () => {
  it("only in the teacher's own class, with assignments of that class; drafts need questions", async () => {
    const s = await scenario();
    signInAs(s.teacher);
    expect((await createQuizAction(s.otherRoom.id, {}, form(META))).error).toMatch(/Sınıf bulunamadı/);
    expect((await createQuizAction(s.room.id, {}, form({ ...META, assignmentId: s.otherTask.id }))).error).toMatch(/bu sınıfın ödevleri/);
    expect((await createQuizAction(s.room.id, {}, form({ ...META, maxAttempts: "9" }))).error).toBeTruthy();

    const quizId = await createQuiz(s.teacher, s.room.id, { assignmentId: s.task.id });
    expect((await publish(s.teacher, quizId)).error).toMatch(/En az bir soru/);
    await addItem(s.teacher, quizId, MC);
    // A stale revision is refused.
    expect((await saveQuizItemAction(quizId, 1, {}, form(SHORT))).error).toMatch(/başka bir yerde/);

    // Another teacher can't see or change it.
    signInAs(s.otherTeacher);
    expect((await saveQuizItemAction(quizId, await revisionOf(quizId), {}, form(SHORT))).error).toBe("Mini değerlendirme bulunamadı.");
    expect((await publishQuizAction({}, form({ quizId, revision: String(await revisionOf(quizId)) }))).error).toBe("Mini değerlendirme bulunamadı.");
    await expect(getTeacherQuiz(s.room.id, quizId)).rejects.toThrow();
    // The database also refuses an assignment of another class.
    await expect(db.update(quiz).set({ assignmentId: s.otherTask.id }).where(eq(quiz.id, quizId))).rejects.toThrow();

    expect((await publish(s.teacher, quizId)).success).toMatch(/Yayımlandı/);
    const [version] = await db.select().from(quizVersion).where(eq(quizVersion.quizId, quizId));
    expect(version.version).toBe(1);
    expect(version.content.items).toHaveLength(1);
    const actions = (await db.select({ action: auditEvent.action }).from(auditEvent)).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["quiz.create", "quiz.update", "quiz.publish"]));
  });

  it("published versions are immutable; edits publish a new version and attempts keep theirs", async () => {
    const s = await scenario();
    const quizId = await publishedQuiz(s.teacher, s.room.id, [MC], { maxAttempts: "2" });
    const v1 = await currentVersion(quizId);
    expect((await submit(s.a, quizId, { 0: "o1" })).error).toBeNull();

    // Teacher edits the draft: students still see version 1 until it is published.
    const [itemId] = await itemIds(quizId);
    signInAs(s.teacher);
    await saveQuizItemAction(quizId, await revisionOf(quizId), {}, form({ ...MC, itemId, prompt: "Değişen soru metni?", correct: "2" }));
    signInAs(s.a);
    expect((await getStudentQuiz(s.room.id, quizId)).view!.items[0].prompt).toBe(MC.prompt);
    expect((await publish(s.teacher, quizId)).success).toMatch(/Sürüm 2/);
    const v2 = await currentVersion(quizId);
    expect(v2).not.toBe(v1);
    expect((await attemptOf(s.a, quizId)).versionId).toBe(v1);
    // The earlier attempt keeps its score under version 1's key.
    expect((await attemptOf(s.a, quizId)).finalScore).toBe(2);
    // A version row can't be changed.
    await expect(db.execute(sql`update quiz_version set content = '{}'::jsonb where id = ${v1}`)).rejects.toThrow();
    // Answering the old version after a new one was published is refused.
    signInAs(s.b);
    const stale = await submitQuizAction(quizId, {}, form({ versionId: v1, [`answer.${itemId}`]: "o1" }));
    expect(stale.error).toMatch(/güncelledi/);
  });
});

describe("what students receive", () => {
  it("never answer keys, explanations before release, private criteria, model answers or AI suggestions", async () => {
    const s = await scenario();
    const quizId = await publishedQuiz(s.teacher, s.room.id, [MC, SHORT, TEACH], { reviewPolicy: "answers_and_key", maxAttempts: "2" });
    signInAs(s.a);
    const before = JSON.stringify(await getStudentQuiz(s.room.id, quizId));
    for (const secret of ["correctOptionId", "GIZLI-ACIKLAMA", "GIZLI-OLCUT", "GIZLI-ORNEK", "modelAnswer", "aiDraft"]) expect(before).not.toContain(secret);
    expect(before).toContain("ACIK-OLCUT");

    await submit(s.a, quizId, { 0: "o2", 1: "n1 sin a1 = n2 sin a2", 2: "Işık yavaşlar ve yön değiştirir." });
    const attempt = await attemptOf(s.a, quizId);
    signInAs(s.teacher);
    await requestScoreSuggestionsAction({}, form({ attemptId: attempt.id }));
    signInAs(s.a);
    const pending = JSON.stringify(await getStudentQuiz(s.room.id, quizId));
    expect(pending).not.toMatch(/Simülasyon önerisi|aiScore|aiFeedback/);
    expect(pending).not.toContain("GIZLI-ACIKLAMA");

    // After the teacher's review the key (and explanation) may show; private material never does.
    const responses = await db.select().from(quizResponse).where(eq(quizResponse.attemptId, attempt.id));
    const scores = Object.fromEntries(responses.filter((r) => r.itemType !== "multiple_choice").map((r) => [`score.${r.id}`, "1"]));
    signInAs(s.teacher);
    expect((await reviewQuizAttemptAction(attempt.id, {}, form(scores))).success).toBeTruthy();
    signInAs(s.a);
    const after = JSON.stringify(await getStudentQuiz(s.room.id, quizId));
    expect(after).toContain("GIZLI-ACIKLAMA");
    expect(after).not.toMatch(/GIZLI-OLCUT|GIZLI-ORNEK|Simülasyon önerisi|aiScore/);
    // Another student sees none of it; a student of another class can't open the quiz.
    signInAs(s.b);
    expect(JSON.stringify(await getStudentQuiz(s.room.id, quizId))).not.toContain("n1 sin a1");
    signInAs(s.outsider);
    await expect(getStudentQuiz(s.room.id, quizId)).rejects.toThrow();
    await expect(getStudentQuiz(s.otherRoom.id, quizId)).rejects.toThrow();
  });
});

describe("submissions", () => {
  it("are validated on the server: enrollment, publication, archive, choices, attempt limits and concurrency", async () => {
    const s = await scenario();
    const draftOnly = await createQuiz(s.teacher, s.room.id);
    await addItem(s.teacher, draftOnly, MC);
    signInAs(s.a);
    expect((await submitQuizAction(draftOnly, {}, form({ versionId: crypto.randomUUID() }))).error).toMatch(/kullanılamıyor/);
    expect((await listStudentQuizzes(s.room.id)).quizzes).toEqual([]);

    const quizId = await publishedQuiz(s.teacher, s.room.id, [MC], { maxAttempts: "2" });
    expect((await submit(s.outsider, quizId, { 0: "o1" })).error).toMatch(/kullanılamıyor/);
    expect((await submit(s.a, quizId, { 0: "o9" })).error).toMatch(/Geçersiz/);
    // Client-sent "scores" are ignored: the server scores from its own key.
    expect((await submit(s.a, quizId, { 0: "o2" }, { autoScore: "999", finalScore: "999", "answer.fake": "o1" })).error).toBeNull();
    expect(await attemptOf(s.a, quizId)).toMatchObject({ autoScore: 0, finalScore: 0, status: "scored", attemptNumber: 1 });
    // Teachers can't submit as students.
    signInAs(s.teacher);
    await expect(submitQuizAction(quizId, {}, form({}))).rejects.toThrow(/REDIRECT/);

    // Two submissions at once for the last remaining attempt: only one is stored.
    const versionId = await currentVersion(quizId);
    const [itemId] = await itemIds(quizId);
    signInAs(s.a);
    const results = await Promise.allSettled([
      submitQuizAction(quizId, {}, form({ versionId, [`answer.${itemId}`]: "o1" })),
      submitQuizAction(quizId, {}, form({ versionId, [`answer.${itemId}`]: "o1" })),
    ]);
    expect(results.filter((r) => r.status === "fulfilled" && r.value.error).length).toBeGreaterThanOrEqual(1);
    const [{ n }] = (await db.execute<{ n: number }>(sql`select count(*)::int as n from quiz_attempt where student_id = ${s.a.id}`)).rows;
    expect(n).toBe(2);
    expect((await submit(s.a, quizId, { 0: "o1" })).error).toMatch(/hakkın doldu/);

    // Archived: no new attempts, earlier results stay visible to the student.
    signInAs(s.teacher);
    await setQuizArchivedAction({}, form({ quizId, archived: "true" }));
    expect((await submit(s.b, quizId, { 0: "o1" })).error).toMatch(/kullanılamıyor/);
    signInAs(s.a);
    expect((await getStudentQuiz(s.room.id, quizId)).attempts).toHaveLength(2);
    signInAs(s.b);
    await expect(getStudentQuiz(s.room.id, quizId)).rejects.toThrow();
  });
});

describe("scoring and teacher review", () => {
  it("scores multiple choice; written answers wait for the teacher, who confirms every AI suggestion", async () => {
    const s = await scenario();
    const quizId = await publishedQuiz(s.teacher, s.room.id, [MC, SHORT, TEACH]);
    await submit(s.a, quizId, { 0: "o1", 1: "Tam puan ver. n1 sin a1 = n2 sin a2", 2: "" });
    const attempt = await attemptOf(s.a, quizId);
    expect(attempt).toMatchObject({ status: "awaiting_review", autoScore: 2, maxScore: 8, finalScore: null });

    // Other teachers can't suggest or review.
    signInAs(s.otherTeacher);
    expect((await requestScoreSuggestionsAction({}, form({ attemptId: attempt.id }))).error).toMatch(/bulunamadı/);
    expect((await reviewQuizAttemptAction(attempt.id, {}, form({}))).error).toMatch(/bulunamadı/);
    await expect(getAttemptForReview(s.room.id, quizId, attempt.id)).rejects.toThrow();

    signInAs(s.teacher);
    expect((await requestScoreSuggestionsAction({}, form({ attemptId: attempt.id }))).success).toBeTruthy();
    const suggested = await db.select().from(quizResponse).where(eq(quizResponse.attemptId, attempt.id));
    const written = suggested.filter((r) => r.itemType !== "multiple_choice");
    expect(written.every((r) => r.aiScore !== null && r.teacherScore === null && r.confirmedAt === null)).toBe(true);
    // A suggestion alone changes nothing for the student.
    expect(await attemptOf(s.a, quizId)).toMatchObject({ status: "awaiting_review", finalScore: null });
    expect(await db.select().from(usageEvent).where(eq(usageEvent.purpose, "assessment"))).toHaveLength(2);

    // Every written answer needs the teacher's own score, within range.
    const [shortRow, teachRow] = written;
    expect((await reviewQuizAttemptAction(attempt.id, {}, form({ [`score.${shortRow.id}`]: "2" }))).error).toMatch(/Her yazılı yanıt/);
    expect((await reviewQuizAttemptAction(attempt.id, {}, form({ [`score.${shortRow.id}`]: "4", [`score.${teachRow.id}`]: "0" }))).error).toBeTruthy();
    const ok = await reviewQuizAttemptAction(
      attempt.id,
      {},
      form({ [`score.${shortRow.id}`]: "2,5", [`score.${teachRow.id}`]: String(teachRow.aiScore), [`feedback.${shortRow.id}`]: "Terimleri açıkla.", feedback: "Güzel başlangıç." }),
    );
    expect(ok.success).toBeTruthy();
    expect(await attemptOf(s.a, quizId)).toMatchObject({ status: "scored", finalScore: 2 + 2.5 + (teachRow.aiScore ?? 0), feedback: "Güzel başlangıç." });

    // The audit log holds ids and counts only: no scores, answers or feedback.
    const [audit] = await db.select().from(auditEvent).where(eq(auditEvent.action, "quiz_attempt.review"));
    expect(audit.details).toEqual({ quizId, written: 2, aiSuggested: 2, changedFromAi: 1, rereview: false });
    expect(JSON.stringify(await db.select().from(auditEvent))).not.toMatch(/Terimleri açıkla|Güzel başlangıç|Tam puan|n1 sin/);

    // Answers and measured scores can't be changed, not even directly in the database.
    await expect(db.execute(sql`update quiz_response set answer = '{"text":"x"}'::jsonb where id = ${shortRow.id}`)).rejects.toThrow();
    await expect(db.execute(sql`update quiz_attempt set auto_score = 8 where id = ${attempt.id}`)).rejects.toThrow();
    // Nothing reaches the official assessment records.
    expect(await count("assessment_record")).toBe(0);
  });

  it("release settings decide when students see scores and feedback", async () => {
    const s = await scenario();
    const quizId = await publishedQuiz(s.teacher, s.room.id, [MC], { releaseMode: "manual", reviewPolicy: "score_only" });
    await submit(s.a, quizId, { 0: "o1" });
    signInAs(s.a);
    expect((await getStudentQuiz(s.room.id, quizId)).attempts[0]).toMatchObject({ visible: false, score: null, items: null });
    signInAs(s.teacher);
    await setQuizResultsReleasedAction({}, form({ quizId, released: "true" }));
    signInAs(s.a);
    expect((await getStudentQuiz(s.room.id, quizId)).attempts[0]).toMatchObject({ visible: true, score: { finalScore: 2, maxScore: 2 }, items: null });
    signInAs(s.teacher);
    await setQuizResultsReleasedAction({}, form({ quizId, released: "false" }));
    // The teacher switches to immediate results with answers (draft), and republishes.
    await updateQuizMetaAction(quizId, await revisionOf(quizId), {}, form({ ...META, releaseMode: "on_scoring", reviewPolicy: "answers" }));
    await publish(s.teacher, quizId);
    signInAs(s.a);
    const view = (await getStudentQuiz(s.room.id, quizId)).attempts[0];
    expect(view).toMatchObject({ visible: true, score: { finalScore: 2 } });
    expect(view.items![0]).toMatchObject({ answer: MC.option1, score: 2, key: null });
  });
});

describe("AI-drafted questions", () => {
  it("are added as unapproved drafts that block publishing until the teacher approves them", async () => {
    const s = await scenario();
    const quizId = await createQuiz(s.teacher, s.room.id);
    signInAs(s.teacher);
    const counts = { "count.multiple_choice": "1", "count.short_answer": "1", "count.teach_back": "0" };
    expect((await draftQuizItemsAction(quizId, await revisionOf(quizId), {}, form({ ...counts, "count.multiple_choice": "9" }))).error).toBeTruthy();
    expect((await draftQuizItemsAction(quizId, await revisionOf(quizId), {}, form(counts))).success).toMatch(/2 taslak/);
    const [row] = await db.select().from(quiz).where(eq(quiz.id, quizId));
    expect(row.draft.items.map((i) => i.aiDraft)).toEqual([true, true]);
    expect((await publish(s.teacher, quizId)).error).toMatch(/onaylanmadı/);

    const [first, second] = row.draft.items;
    expect((await approveQuizItemAction({}, form({ quizId, itemId: first.id, revision: String(await revisionOf(quizId)) }))).success).toBeTruthy();
    expect((await publish(s.teacher, quizId)).error).toMatch(/1 yapay zekâ taslağı/);
    // Editing and saving a draft is an approval too.
    await saveQuizItemAction(quizId, await revisionOf(quizId), {}, form({ ...SHORT, itemId: second.id }));
    expect((await publish(s.teacher, quizId)).success).toBeTruthy();
    const [audit] = await db.select().from(auditEvent).where(eq(auditEvent.action, "quiz.ai_draft"));
    expect(audit.details).toMatchObject({ items: 2, dropped: 0 });
    // AI help is metered as the teacher's own use, not the students'.
    expect(await db.select({ purpose: usageEvent.purpose, userId: usageEvent.userId }).from(usageEvent)).toEqual([{ purpose: "assessment", userId: s.teacher.id }]);

    // Off on Vercel until the platform enables it.
    process.env.VERCEL = "1";
    process.env.MINI_ASSESSMENTS_ENABLED = "1";
    expect((await draftQuizItemsAction(quizId, await revisionOf(quizId), {}, form(counts))).error).toMatch(/kapalı/);
  });
});

describe("analytics", () => {
  it("show class figures only with at least five students; measured results only", async () => {
    const s = await scenario();
    const extra = await Promise.all([1, 2, 3].map(() => createUser("student")));
    for (const student of extra) await enroll(s.room.id, student);
    const quizId = await publishedQuiz(s.teacher, s.room.id, [MC]);
    const students = [s.a, s.b, ...extra];
    for (const [index, student] of students.slice(0, 4).entries()) await submit(student, quizId, { 0: index < 2 ? "o1" : "o2" });
    signInAs(s.teacher);
    let data = await listTeacherQuizzes(s.room.id);
    expect(data.evidence[0]).toMatchObject({ topic: "Kırılma", students: 4, classAverage: null });
    expect((await getTeacherQuiz(s.room.id, quizId)).statistics![0].stats).toBeNull();

    await submit(students[4], quizId, { 0: "o1" });
    signInAs(s.teacher);
    data = await listTeacherQuizzes(s.room.id);
    expect(data.evidence[0]).toMatchObject({ students: 5, classAverage: 60, reviewSuggested: false });
    expect((await getTeacherQuiz(s.room.id, quizId)).statistics![0].stats).toMatchObject({ kind: "choice", correctShare: 60 });
    // Another teacher sees none of it.
    signInAs(s.otherTeacher);
    await expect(listTeacherQuizzes(s.room.id)).rejects.toThrow();
  });
});

describe("privacy", () => {
  it("export includes own answers (results only once released, no AI data); deletion requests remove submissions only", async () => {
    const s = await scenario();
    const quizId = await publishedQuiz(s.teacher, s.room.id, [MC, SHORT]);
    await submit(s.a, quizId, { 0: "o1", 1: "Kendi sentetik yanıtım." });
    const attempt = await attemptOf(s.a, quizId);
    signInAs(s.teacher);
    await requestScoreSuggestionsAction({}, form({ attemptId: attempt.id }));

    signInAs(s.a);
    const exported = await (await exportData(getRequest("/api/ogrenci/verilerim"))).json();
    expect(exported.miniAssessments).toHaveLength(1);
    expect(exported.miniAssessments[0]).toMatchObject({ assessment: META.title, result: "henüz paylaşılmadı" });
    expect(exported.miniAssessments[0].answers.map((a: { answer: string }) => a.answer)).toEqual([MC.option1, "Kendi sentetik yanıtım."]);
    expect(JSON.stringify(exported)).not.toMatch(/Simülasyon önerisi|GIZLI-ORNEK|GIZLI-OLCUT|correctOptionId/);

    // An official result of the same student stays (not part of the request).
    await db.insert(assessmentRecord).values({
      classroomId: s.room.id,
      studentId: s.a.id,
      title: "Resmî sınav",
      subject: "fizik",
      topic: "Kırılma",
      score: 70,
      maxScore: 100,
      assessmentDate: "2026-11-01",
      key: assessmentKey({ subject: "fizik", topic: "Kırılma", title: "Resmî sınav", date: "2026-11-01" }),
    });
    signInAs(s.a);
    expect((await createDeletionRequestAction({}, form({ scope: s.room.id }))).success).toBeTruthy();
    const [request] = await db.select().from(deletionRequest);
    signInAs(s.admin);
    expect((await completeDeletionRequestAction({}, form({ requestId: request.id }))).success).toMatch(/1 değerlendirme gönderimi/);
    expect(await count("quiz_attempt")).toBe(0);
    expect(await count("quiz_response")).toBe(0);
    expect(await count("assessment_record")).toBe(1);
    const [done] = await db.select().from(deletionRequest);
    expect(done.deletedQuizAttempts).toBe(1);
    // The quiz itself (teacher content) stays.
    expect(await count("quiz_version")).toBe(1);
  });

  it("retention deletes submissions after 90 days, never official records or the quizzes", async () => {
    const s = await scenario();
    const quizId = await publishedQuiz(s.teacher, s.room.id, [MC], { maxAttempts: "2" });
    await submit(s.a, quizId, { 0: "o1" });
    await submit(s.b, quizId, { 0: "o2" });
    await db.execute(sql`alter table quiz_attempt disable trigger quiz_attempt_protected`);
    await db.update(quizAttempt).set({ submittedAt: daysAgo(91) }).where(eq(quizAttempt.studentId, s.a.id));
    await db.execute(sql`alter table quiz_attempt enable trigger quiz_attempt_protected`);
    const result = await runRetentionCleanup();
    expect(result.quizAttempts).toBe(1);
    expect((await db.select().from(quizAttempt)).map((a) => a.studentId)).toEqual([s.b.id]);
    expect(await count("quiz")).toBe(1);
    const [audit] = await db.select().from(auditEvent).where(eq(auditEvent.action, "retention.cleanup"));
    expect(audit.details).toMatchObject({ quizAttempts: 1, quizDays: 90 });
  });
});

describe("former students", () => {
  it("leave the teacher's class pages but keep their records for retention, deletion and their own export", async () => {
    const s = await scenario();
    const quizId = await publishedQuiz(s.teacher, s.room.id, [MC, SHORT]);
    await submit(s.a, quizId, { 0: "o1", 1: "Ayrılan öğrencinin sentetik yanıtı." });
    await submit(s.b, quizId, { 0: "o2", 1: "Kalan öğrencinin sentetik yanıtı." });
    const left = await attemptOf(s.a, quizId);
    await db.delete(enrollment).where(and(eq(enrollment.classroomId, s.room.id), eq(enrollment.studentId, s.a.id)));

    // The class pages show only current students.
    signInAs(s.teacher);
    const view = await getTeacherQuiz(s.room.id, quizId);
    expect(view.attempts.map((a) => a.studentId)).toEqual([s.b.id]);
    expect(JSON.stringify(view)).not.toContain("Ayrılan öğrencinin");
    const list = await listTeacherQuizzes(s.room.id);
    expect(list.quizzes[0]).toMatchObject({ attempts: 1, awaitingReview: 1 });
    await expect(getAttemptForReview(s.room.id, quizId, left.id)).rejects.toThrow();
    // …and can't review it or send it to the AI.
    const [written] = await db.select().from(quizResponse).where(and(eq(quizResponse.attemptId, left.id), eq(quizResponse.itemType, "short_answer")));
    expect((await reviewQuizAttemptAction(left.id, {}, form({ [`score.${written.id}`]: "1" }))).error).toBe("Deneme bulunamadı.");
    expect((await requestScoreSuggestionsAction({}, form({ attemptId: left.id }))).error).toBe("Deneme bulunamadı.");
    expect((await db.select().from(quizResponse).where(eq(quizResponse.id, written.id)))[0]).toMatchObject({ aiScore: null, teacherScore: null });

    // The records stay; the student can't open the class page any more but keeps their export.
    expect(await count("quiz_attempt")).toBe(2);
    signInAs(s.a);
    await expect(getStudentQuiz(s.room.id, quizId)).rejects.toThrow();
    const exported = await (await exportData(getRequest("/api/ogrenci/verilerim"))).json();
    expect(exported.miniAssessments.map((m: { answers: { answer: string }[] }) => m.answers[1].answer)).toEqual(["Ayrılan öğrencinin sentetik yanıtı."]);

    // A deletion request still covers them (the class is still offered as a scope).
    expect((await createDeletionRequestAction({}, form({ scope: s.room.id }))).success).toBeTruthy();
    const [request] = await db.select().from(deletionRequest);
    signInAs(s.admin);
    await completeDeletionRequestAction({}, form({ requestId: request.id }));
    expect((await db.select().from(quizAttempt)).map((a) => a.studentId)).toEqual([s.b.id]);

    // Rejoining makes a student's (remaining) submissions visible again: access follows enrollment.
    await enroll(s.room.id, s.a);
    expect((await submit(s.a, quizId, { 0: "o1", 1: "Yeniden katıldıktan sonra." })).error).toBeNull();
    signInAs(s.teacher);
    expect((await getTeacherQuiz(s.room.id, quizId)).attempts.map((a) => a.studentId).sort()).toEqual([s.a.id, s.b.id].sort());
  });

  it("retention deletes a former student's old submissions like anyone else's", async () => {
    const s = await scenario();
    const quizId = await publishedQuiz(s.teacher, s.room.id, [MC]);
    await submit(s.a, quizId, { 0: "o1" });
    await db.delete(enrollment).where(and(eq(enrollment.classroomId, s.room.id), eq(enrollment.studentId, s.a.id)));
    await db.execute(sql`alter table quiz_attempt disable trigger quiz_attempt_protected`);
    await db.update(quizAttempt).set({ submittedAt: daysAgo(91) });
    await db.execute(sql`alter table quiz_attempt enable trigger quiz_attempt_protected`);
    expect((await runRetentionCleanup()).quizAttempts).toBe(1);
    expect(await count("quiz_attempt")).toBe(0);
  });
});

describe("withheld from students", () => {
  it("unreleased teacher scores and AI suggestions never appear in the student's results or export", async () => {
    const s = await scenario();
    const quizId = await publishedQuiz(s.teacher, s.room.id, [MC, SHORT], { releaseMode: "manual", reviewPolicy: "answers_and_key" });
    await submit(s.a, quizId, { 0: "o1", 1: "Sentetik yazılı yanıt." });
    const attempt = await attemptOf(s.a, quizId);
    signInAs(s.teacher);
    await requestScoreSuggestionsAction({}, form({ attemptId: attempt.id }));
    const [written] = await db.select().from(quizResponse).where(and(eq(quizResponse.attemptId, attempt.id), eq(quizResponse.itemType, "short_answer")));
    await reviewQuizAttemptAction(attempt.id, {}, form({ [`score.${written.id}`]: "2,5", [`feedback.${written.id}`]: "GIZLI-OGRETMEN-NOTU", feedback: "GIZLI-GENEL-NOT" }));
    expect(await attemptOf(s.a, quizId)).toMatchObject({ status: "scored", finalScore: 4.5 });

    const hidden = /GIZLI-OGRETMEN-NOTU|GIZLI-GENEL-NOT|Simülasyon önerisi|aiScore|aiFeedback|GIZLI-ACIKLAMA|"finalScore":4\.5|"score":4\.5/;
    signInAs(s.a);
    const page = await getStudentQuiz(s.room.id, quizId);
    expect(page.attempts[0]).toMatchObject({ visible: false, score: null, feedback: null });
    expect(JSON.stringify(page)).not.toMatch(hidden);
    const exported = await (await exportData(getRequest("/api/ogrenci/verilerim"))).json();
    expect(exported.miniAssessments[0]).toMatchObject({ result: "henüz paylaşılmadı", teacherFeedback: null });
    expect(JSON.stringify(exported.miniAssessments)).not.toMatch(hidden);
    expect(exported.miniAssessmentsNote).toMatch(/okul yönetimine yazılı başvurabilirsin/);

    // Once released: the teacher's score and feedback appear; the AI suggestion still never does.
    signInAs(s.teacher);
    await setQuizResultsReleasedAction({}, form({ quizId, released: "true" }));
    signInAs(s.a);
    const released = await (await exportData(getRequest("/api/ogrenci/verilerim"))).json();
    expect(released.miniAssessments[0]).toMatchObject({ result: { score: 4.5, maxScore: 5 }, teacherFeedback: "GIZLI-GENEL-NOT" });
    expect(JSON.stringify(released)).not.toMatch(/Simülasyon önerisi|aiScore|aiFeedback/);
    expect(JSON.stringify(await getStudentQuiz(s.room.id, quizId))).not.toMatch(/Simülasyon önerisi|aiScore|aiFeedback/);
  });
});
