"use server";

import { randomBytes } from "node:crypto";
import { and, count, eq, inArray, isNull, max, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { assignment, classroom, enrollment, quiz, quizAttempt, quizResponse, quizVersion } from "@/db/schema";
import { type ActionState, formValues, validationError } from "@/lib/action-state";
import {
  QUIZ_ITEM_TYPES,
  QUIZ_LIMITS,
  QUIZ_META_FIELDS,
  type QuizContent,
  type QuizItem,
  type QuizItemType,
  type WrittenItem,
  parseItemForm,
  parseTeacherScore,
  publishProblems,
  quizMetaSchema,
  scoreSubmission,
} from "@/lib/quiz";
import { uuidSchema } from "@/lib/validation";
import { recordAudit } from "@/server/audit";
import { isUniqueViolation } from "@/server/db-errors";
import { QuizAiError, draftQuizItems, suggestWrittenScore } from "@/server/quizzes/ai";
import { draftToItems, interpretSuggestion } from "@/server/quizzes/ai-prompt";
import { miniAssessmentsEnabled, quizAiEnabled } from "@/server/quizzes/config";
import { consumeRateLimit } from "@/server/rate-limit";
import { requireRole } from "@/server/session";

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

const NOT_FOUND = "Mini değerlendirme bulunamadı.";
const STALE = "Bu değerlendirme siz düzenlerken başka bir yerde değiştirildi. Sayfayı yenileyip tekrar deneyin.";
const ARCHIVED = "Arşivlenmiş bir değerlendirme değiştirilemez. Önce arşivden çıkarın.";
const DISABLED = "Mini değerlendirmeler bu ortamda henüz kullanıma açılmadı.";

function uuidField(formData: FormData, name: string): string | null {
  const parsed = uuidSchema.safeParse(formData.get(name));
  return parsed.success ? parsed.data : null;
}

const newItemId = () => `s${randomBytes(4).toString("hex")}`;

/** The teacher's own quiz, locked for the transaction (with its class's archive state). */
async function lockOwnQuiz(tx: Executor, teacherId: string, quizId: string) {
  const [row] = await tx
    .select({ quiz, classroomArchivedAt: classroom.archivedAt })
    .from(quiz)
    .innerJoin(classroom, eq(classroom.id, quiz.classroomId))
    .where(and(eq(quiz.id, quizId), eq(classroom.teacherId, teacherId)))
    .for("update", { of: quiz });
  return row ?? null;
}

/** An assignment of this class, or an error (also enforced by the database). */
async function checkAssignment(tx: Executor, classroomId: string, assignmentId: string | null) {
  if (!assignmentId) return true;
  const [row] = await tx
    .select({ id: assignment.id })
    .from(assignment)
    .where(and(eq(assignment.id, assignmentId), eq(assignment.classroomId, classroomId)));
  return Boolean(row);
}

/** A new mini assessment (draft) in one of the teacher's open classes. */
export async function createQuizAction(classroomId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const values = formValues(formData, [...QUIZ_META_FIELDS]);
  if (!(await miniAssessmentsEnabled())) return { error: DISABLED, values };
  if (!uuidSchema.safeParse(classroomId).success) return { error: "Sınıf bulunamadı.", values };
  const parsed = quizMetaSchema.safeParse(values);
  if (!parsed.success) return validationError(parsed.error, values);
  const { maxAttempts, releaseMode, reviewPolicy, assignmentId, ...meta } = parsed.data;

  const id = await db.transaction(async (tx) => {
    const [room] = await tx
      .select({ id: classroom.id })
      .from(classroom)
      .where(and(eq(classroom.id, classroomId), eq(classroom.teacherId, teacher.id), isNull(classroom.archivedAt)));
    if (!room) return { error: "Sınıf bulunamadı veya arşivlenmiş." };
    if (!(await checkAssignment(tx, room.id, assignmentId))) return { error: "Yalnızca bu sınıfın ödevleri seçilebilir." };
    const draft: QuizContent = { ...meta, settings: { maxAttempts, releaseMode, reviewPolicy }, items: [] };
    const [row] = await tx
      .insert(quiz)
      .values({ classroomId: room.id, createdById: teacher.id, assignmentId, draft })
      .returning({ id: quiz.id });
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "quiz.create",
      targetType: "quiz",
      targetId: row.id,
      details: { classroomId: room.id, assignmentId, settings: { maxAttempts, releaseMode, reviewPolicy } },
    });
    return { id: row.id, classroomId: room.id };
  });
  if ("error" in id) return { error: id.error, values };
  redirect(`/ogretmen/siniflar/${id.classroomId}/degerlendirmeler/${id.id}`);
}

/** Title, objective, topic, settings and the linked assignment (draft; published on the next publish). */
export async function updateQuizMetaAction(quizId: string, revision: number, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const values = formValues(formData, [...QUIZ_META_FIELDS]);
  if (!uuidSchema.safeParse(quizId).success) return { error: NOT_FOUND, values };
  const parsed = quizMetaSchema.safeParse(values);
  if (!parsed.success) return validationError(parsed.error, values);
  const { maxAttempts, releaseMode, reviewPolicy, assignmentId, ...meta } = parsed.data;

  const result = await db.transaction(async (tx) => {
    const row = await lockOwnQuiz(tx, teacher.id, quizId);
    if (!row) return { error: NOT_FOUND };
    if (row.quiz.archivedAt) return { error: ARCHIVED };
    if (row.quiz.draftRevision !== revision) return { error: STALE };
    if (!(await checkAssignment(tx, row.quiz.classroomId, assignmentId))) return { error: "Yalnızca bu sınıfın ödevleri seçilebilir." };
    const before = row.quiz.draft;
    const settings = { maxAttempts, releaseMode, reviewPolicy };
    const fields = [
      ...(["title", "learningObjective", "topic", "subject", "gradeLevel"] as const).filter((f) => before[f] !== meta[f]),
      ...(["maxAttempts", "releaseMode", "reviewPolicy"] as const).filter((f) => before.settings[f] !== settings[f]),
      ...(row.quiz.assignmentId !== assignmentId ? ["assignmentId"] : []),
    ];
    if (!fields.length) return { ok: true };
    await tx
      .update(quiz)
      .set({ draft: { ...before, ...meta, settings }, assignmentId, draftRevision: row.quiz.draftRevision + 1 })
      .where(eq(quiz.id, quizId));
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "quiz.update",
      targetType: "quiz",
      targetId: quizId,
      details: { fields, draftRevision: row.quiz.draftRevision + 1 },
    });
    return { ok: true };
  });
  if ("error" in result) return { error: result.error, values };
  refresh();
  return { success: "Bilgiler kaydedildi. Öğrenciler değişiklikleri yeniden yayımladığınızda görür." };
}

/** Applies a change to the draft's item list under the revision check, with an audit record. */
async function changeItems(
  teacherId: string,
  quizId: string,
  revision: number,
  change: (items: QuizItem[]) => QuizItem[] | { error: string },
  details: Record<string, unknown>,
): Promise<ActionState> {
  const result = await db.transaction(async (tx) => {
    const row = await lockOwnQuiz(tx, teacherId, quizId);
    if (!row) return { error: NOT_FOUND };
    if (row.quiz.archivedAt) return { error: ARCHIVED };
    if (row.quiz.draftRevision !== revision) return { error: STALE };
    const items = change(row.quiz.draft.items);
    if ("error" in items) return items;
    await tx
      .update(quiz)
      .set({ draft: { ...row.quiz.draft, items }, draftRevision: row.quiz.draftRevision + 1 })
      .where(eq(quiz.id, quizId));
    await recordAudit(tx, {
      actorId: teacherId,
      action: "quiz.update",
      targetType: "quiz",
      targetId: quizId,
      details: { fields: ["items"], draftRevision: row.quiz.draftRevision + 1, ...details },
    });
    return { ok: true };
  });
  if ("error" in result) return { error: result.error };
  refresh();
  return { success: "Soru kaydedildi." };
}

const ITEM_FIELDS = ["itemId", "type", "prompt", "option1", "option2", "option3", "option4", "option5", "option6", "correct", "points", "explanation", "criteria", "modelAnswer", "criteriaVisible"];

/** Adds or edits one question. Saving an AI-drafted question is the teacher's approval of it. */
export async function saveQuizItemAction(quizId: string, revision: number, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const values = formValues(formData, ITEM_FIELDS);
  if (!uuidSchema.safeParse(quizId).success) return { error: NOT_FOUND, values };
  const existing = values.itemId || null;
  const parsed = parseItemForm(values, existing ?? newItemId());
  if ("error" in parsed) return { error: parsed.error, values };
  const result = await changeItems(
    teacher.id,
    quizId,
    revision,
    (items) => {
      if (existing) {
        if (!items.some((i) => i.id === existing)) return { error: "Soru bulunamadı; sayfayı yenileyin." };
        return items.map((i) => (i.id === existing ? parsed.item : i));
      }
      if (items.length >= QUIZ_LIMITS.maxItems) return { error: `En fazla ${QUIZ_LIMITS.maxItems} soru eklenebilir.` };
      return [...items, parsed.item];
    },
    { itemType: parsed.item.type, change: existing ? "edit" : "add" },
  );
  return result.error ? { ...result, values } : result;
}

export async function deleteQuizItemAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const quizId = uuidField(formData, "quizId");
  const itemId = String(formData.get("itemId") ?? "");
  if (!quizId || !itemId) return { error: NOT_FOUND };
  const result = await changeItems(
    teacher.id,
    quizId,
    Number(formData.get("revision")),
    (items) => (items.some((i) => i.id === itemId) ? items.filter((i) => i.id !== itemId) : { error: "Soru bulunamadı." }),
    { change: "delete" },
  );
  return result.success ? { success: "Soru silindi." } : result;
}

/** The teacher approves an AI-drafted question as it is (editing and saving it approves it too). */
export async function approveQuizItemAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const quizId = uuidField(formData, "quizId");
  const itemId = String(formData.get("itemId") ?? "");
  if (!quizId || !itemId) return { error: NOT_FOUND };
  const result = await changeItems(
    teacher.id,
    quizId,
    Number(formData.get("revision")),
    (items) =>
      items.some((i) => i.id === itemId && i.aiDraft)
        ? items.map((i) => (i.id === itemId ? { ...i, aiDraft: false } : i))
        : { error: "Onay bekleyen böyle bir soru yok." },
    { change: "approve_ai_draft" },
  );
  return result.success ? { success: "Soru onaylandı." } : result;
}

export async function moveQuizItemAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const quizId = uuidField(formData, "quizId");
  const itemId = String(formData.get("itemId") ?? "");
  const up = formData.get("direction") === "up";
  if (!quizId || !itemId) return { error: NOT_FOUND };
  const result = await changeItems(
    teacher.id,
    quizId,
    Number(formData.get("revision")),
    (items) => {
      const index = items.findIndex((i) => i.id === itemId);
      const target = up ? index - 1 : index + 1;
      if (index < 0 || target < 0 || target >= items.length) return { error: "Soru taşınamadı." };
      const next = [...items];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    },
    { change: "move" },
  );
  return result.success ? { success: "Sıra değişti." } : result;
}

/**
 * AI-drafted questions, appended as unapproved drafts: they can't be published until the teacher
 * approves (or edits) each one. Mock AI in development.
 */
export async function draftQuizItemsAction(quizId: string, revision: number, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  if (!uuidSchema.safeParse(quizId).success) return { error: NOT_FOUND };
  if (!(await quizAiEnabled())) return { error: "Yapay zekâ yardımı bu ortamda kapalı." };
  const counts = Object.fromEntries(QUIZ_ITEM_TYPES.map((t) => [t, Number(formData.get(`count.${t}`) ?? 0)])) as Record<QuizItemType, number>;
  const total = Object.values(counts).reduce((s, n) => s + n, 0);
  if (Object.values(counts).some((n) => !Number.isInteger(n) || n < 0 || n > 5) || total < 1 || total > QUIZ_LIMITS.draftMax) {
    return { error: `Her türden 0-5, toplam 1-${QUIZ_LIMITS.draftMax} soru isteyebilirsiniz.` };
  }

  const [row] = await db
    .select({ quiz })
    .from(quiz)
    .innerJoin(classroom, eq(classroom.id, quiz.classroomId))
    .where(and(eq(quiz.id, quizId), eq(classroom.teacherId, teacher.id)));
  if (!row) return { error: NOT_FOUND };
  if (row.quiz.archivedAt) return { error: ARCHIVED };
  if (row.quiz.draftRevision !== revision) return { error: STALE };
  if (row.quiz.draft.items.length + total > QUIZ_LIMITS.maxItems) return { error: `Bir değerlendirmede en fazla ${QUIZ_LIMITS.maxItems} soru olabilir.` };
  if (!(await consumeRateLimit(`quiz-ai-draft:${teacher.id}`, 20, 3600))) return { error: "Çok fazla taslak istediniz. Biraz sonra tekrar deneyin." };

  const { draft } = row.quiz;
  let output;
  try {
    output = await draftQuizItems(
      { teacherId: teacher.id, classroomId: row.quiz.classroomId },
      { subject: draft.subject, gradeLevel: draft.gradeLevel, topic: draft.topic, learningObjective: draft.learningObjective, counts },
    );
  } catch (error) {
    if (error instanceof QuizAiError) return { error: error.message };
    throw error;
  }
  const { items, dropped } = draftToItems(output, newItemId, total);
  if (!items.length) return { error: "Yapay zekâ kullanılabilir bir soru taslağı üretmedi. Soruları elle ekleyebilirsiniz." };
  const result = await db.transaction(async (tx) => {
    const locked = await lockOwnQuiz(tx, teacher.id, quizId);
    if (!locked || locked.quiz.draftRevision !== revision) return { error: STALE };
    const next = [...locked.quiz.draft.items, ...items].slice(0, QUIZ_LIMITS.maxItems);
    await tx
      .update(quiz)
      .set({ draft: { ...locked.quiz.draft, items: next }, draftRevision: locked.quiz.draftRevision + 1 })
      .where(eq(quiz.id, quizId));
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "quiz.ai_draft",
      targetType: "quiz",
      targetId: quizId,
      details: { items: items.length, dropped, draftRevision: locked.quiz.draftRevision + 1 },
    });
    return { ok: true };
  });
  if ("error" in result) return { error: result.error };
  refresh();
  return {
    success: `${items.length} taslak soru eklendi${dropped ? ` (${dropped} kullanılamayan taslak atlandı)` : ""}. Yayımlamadan önce her birini inceleyip onaylayın.`,
  };
}

/** Publishes the draft as a new immutable version; earlier attempts keep their own version. */
export async function publishQuizAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const quizId = uuidField(formData, "quizId");
  if (!quizId) return { error: NOT_FOUND };
  if (!(await miniAssessmentsEnabled())) return { error: DISABLED };
  const revision = Number(formData.get("revision"));
  const result = await db.transaction(async (tx) => {
    const row = await lockOwnQuiz(tx, teacher.id, quizId);
    if (!row) return { error: NOT_FOUND };
    if (row.quiz.archivedAt) return { error: ARCHIVED };
    if (row.classroomArchivedAt) return { error: "Arşivlenmiş bir sınıfta yayımlanamaz." };
    if (row.quiz.draftRevision !== revision) return { error: STALE };
    if (row.quiz.currentVersionId && row.quiz.publishedRevision === row.quiz.draftRevision) return { error: "Yayımlanmamış bir değişiklik yok." };
    const problems = publishProblems(row.quiz.draft);
    if (problems.length) return { error: problems.join(" ") };
    const [{ latest }] = await tx.select({ latest: max(quizVersion.version) }).from(quizVersion).where(eq(quizVersion.quizId, quizId));
    const version = (latest ?? 0) + 1;
    const [created] = await tx
      .insert(quizVersion)
      .values({ quizId, version, content: row.quiz.draft, createdById: teacher.id })
      .returning({ id: quizVersion.id });
    await tx.update(quiz).set({ currentVersionId: created.id, publishedRevision: row.quiz.draftRevision }).where(eq(quiz.id, quizId));
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "quiz.publish",
      targetType: "quiz",
      targetId: quizId,
      details: { version, versionId: created.id, items: row.quiz.draft.items.length },
    });
    return { version };
  });
  if ("error" in result) return { error: result.error };
  refresh();
  return {
    success:
      result.version === 1
        ? "Yayımlandı: sınıftaki öğrenciler artık görebilir."
        : `Sürüm ${result.version} yayımlandı. Önceki denemeler kendi sürümleriyle saklanır.`,
  };
}

export async function setQuizArchivedAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const quizId = uuidField(formData, "quizId");
  if (!quizId) return { error: NOT_FOUND };
  const archive = formData.get("archived") === "true";
  const ownClasses = db.select({ id: classroom.id }).from(classroom).where(eq(classroom.teacherId, teacher.id));
  const changed = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(quiz)
      .set({ archivedAt: archive ? new Date() : null })
      .where(and(eq(quiz.id, quizId), inArray(quiz.classroomId, ownClasses), archive ? isNull(quiz.archivedAt) : sql`${quiz.archivedAt} is not null`))
      .returning({ id: quiz.id });
    if (!row) return false;
    await recordAudit(tx, { actorId: teacher.id, action: archive ? "quiz.archive" : "quiz.restore", targetType: "quiz", targetId: quizId });
    return true;
  });
  if (!changed) return { error: NOT_FOUND };
  refresh();
  return { success: archive ? "Arşivlendi: öğrenciler yeni deneme yapamaz; mevcut sonuçlar saklanır." : "Arşivden çıkarıldı." };
}

/** "Ben paylaşınca" mode: makes scored results visible to students (or hides them again). */
export async function setQuizResultsReleasedAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const quizId = uuidField(formData, "quizId");
  if (!quizId) return { error: NOT_FOUND };
  const release = formData.get("released") === "true";
  const ownClasses = db.select({ id: classroom.id }).from(classroom).where(eq(classroom.teacherId, teacher.id));
  const changed = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(quiz)
      .set({ resultsReleasedAt: release ? new Date() : null })
      .where(and(eq(quiz.id, quizId), inArray(quiz.classroomId, ownClasses)))
      .returning({ id: quiz.id });
    if (!row) return false;
    await recordAudit(tx, {
      actorId: teacher.id,
      action: release ? "quiz.results_released" : "quiz.results_hidden",
      targetType: "quiz",
      targetId: quizId,
    });
    return true;
  });
  if (!changed) return { error: NOT_FOUND };
  refresh();
  return { success: release ? "Puanlanmış sonuçlar öğrencilere açıldı." : "Sonuçlar öğrencilerden gizlendi." };
}

/**
 * A student's submission. Everything comes from the database: the quiz must be published, not
 * archived, in a class the student is enrolled in (and not archived), the answered version must
 * still be the current one, and attempts are limited (a unique attempt number per student makes
 * concurrent submissions safe). Multiple choice is scored here; written answers wait for the teacher.
 */
export async function submitQuizAction(quizId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const student = await requireRole("student");
  if (!(await miniAssessmentsEnabled())) return { error: DISABLED };
  if (!uuidSchema.safeParse(quizId).success) return { error: NOT_FOUND };
  const answered = uuidField(formData, "versionId");
  const form: Record<string, string> = {};
  for (const [key, value] of formData.entries()) if (key.startsWith("answer.") && typeof value === "string") form[key] = value;

  let result: { error: string } | { classroomId: string };
  try {
    result = await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ quizId: quiz.id, classroomId: quiz.classroomId, versionId: quizVersion.id, content: quizVersion.content })
        .from(quiz)
        .innerJoin(classroom, eq(classroom.id, quiz.classroomId))
        .innerJoin(enrollment, and(eq(enrollment.classroomId, quiz.classroomId), eq(enrollment.studentId, student.id)))
        .innerJoin(quizVersion, eq(quizVersion.id, quiz.currentVersionId))
        .where(and(eq(quiz.id, quizId), isNull(quiz.archivedAt), isNull(classroom.archivedAt)));
      if (!row) return { error: "Bu değerlendirme şu an kullanılamıyor." };
      if (answered !== row.versionId) return { error: "Öğretmenin değerlendirmeyi güncelledi. Sayfayı yenileyip yeni sürümü yanıtla." };
      const [{ used }] = await tx
        .select({ used: count() })
        .from(quizAttempt)
        .where(and(eq(quizAttempt.quizId, row.quizId), eq(quizAttempt.studentId, student.id)));
      if (used >= row.content.settings.maxAttempts) return { error: "Bu değerlendirme için deneme hakkın doldu." };
      const scored = scoreSubmission(row.content, form);
      if ("error" in scored) return scored;
      const [attempt] = await tx
        .insert(quizAttempt)
        .values({
          quizId: row.quizId,
          versionId: row.versionId,
          classroomId: row.classroomId,
          studentId: student.id,
          attemptNumber: used + 1,
          status: scored.needsReview ? "awaiting_review" : "scored",
          autoScore: scored.autoScore,
          maxScore: scored.maxScore,
          finalScore: scored.needsReview ? null : scored.autoScore,
        })
        .returning({ id: quizAttempt.id });
      await tx.insert(quizResponse).values(
        scored.responses.map((r) => ({
          attemptId: attempt.id,
          itemId: r.itemId,
          itemType: r.itemType,
          answer: r.answer,
          maxScore: r.maxScore,
          autoScore: r.autoScore,
        })),
      );
      return { classroomId: row.classroomId };
    });
  } catch (error) {
    if (isUniqueViolation(error, "quiz_attempt_number_unique")) return { error: "Bu deneme zaten gönderildi." };
    throw error;
  }
  if ("error" in result) return { error: result.error };
  redirect(`/ogrenci/siniflar/${result.classroomId}/degerlendirmeler/${quizId}?gonderildi=1`);
}

/**
 * The teacher's own attempt (by class ownership) with its version content, only while the student
 * is still enrolled: a former student's submission can't be reviewed or sent to the AI.
 */
async function ownAttempt(tx: Executor, teacherId: string, attemptId: string) {
  const [row] = await tx
    .select({ attempt: quizAttempt, content: quizVersion.content })
    .from(quizAttempt)
    .innerJoin(classroom, eq(classroom.id, quizAttempt.classroomId))
    .innerJoin(quizVersion, eq(quizVersion.id, quizAttempt.versionId))
    .innerJoin(enrollment, and(eq(enrollment.classroomId, quizAttempt.classroomId), eq(enrollment.studentId, quizAttempt.studentId)))
    .where(and(eq(quizAttempt.id, attemptId), eq(classroom.teacherId, teacherId)));
  return row ?? null;
}

/**
 * AI score and feedback suggestions for the written answers of one attempt. Provisional: they are
 * stored apart from the teacher's score, never shown to the student, and every one has to be
 * confirmed or changed by the teacher.
 */
export async function requestScoreSuggestionsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  const attemptId = uuidField(formData, "attemptId");
  if (!attemptId) return { error: "Deneme bulunamadı." };
  if (!(await quizAiEnabled())) return { error: "Yapay zekâ yardımı bu ortamda kapalı." };
  const row = await ownAttempt(db, teacher.id, attemptId);
  if (!row) return { error: "Deneme bulunamadı." };
  const responses = await db.select().from(quizResponse).where(eq(quizResponse.attemptId, attemptId));
  const written = responses.filter((r) => r.itemType !== "multiple_choice");
  if (!written.length) return { error: "Bu denemede yazılı yanıt yok." };
  if (!(await consumeRateLimit(`quiz-ai-suggest:${teacher.id}`, 60, 3600))) return { error: "Çok fazla öneri istediniz. Biraz sonra tekrar deneyin." };

  const { content } = row;
  const suggestions: { id: string; score: number; feedback: string }[] = [];
  try {
    for (const response of written) {
      const found = content.items.find((i) => i.id === response.itemId);
      if (!found || found.type === "multiple_choice") continue;
      const item: WrittenItem = found;
      const answer = "text" in response.answer ? response.answer.text : "";
      const output = await suggestWrittenScore(
        { teacherId: teacher.id, classroomId: row.attempt.classroomId },
        { item, answer, subject: content.subject, gradeLevel: content.gradeLevel, topic: content.topic },
      );
      suggestions.push({ id: response.id, ...interpretSuggestion(output, item) });
    }
  } catch (error) {
    if (error instanceof QuizAiError) return { error: error.message };
    throw error;
  }
  await db.transaction(async (tx) => {
    for (const s of suggestions) {
      await tx.update(quizResponse).set({ aiScore: s.score, aiFeedback: s.feedback, aiSuggestedAt: new Date() }).where(eq(quizResponse.id, s.id));
    }
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "quiz_attempt.ai_suggest",
      targetType: "quiz_attempt",
      targetId: attemptId,
      details: { quizId: row.attempt.quizId, items: suggestions.length },
    });
  });
  refresh();
  return { success: `${suggestions.length} yanıt için yapay zekâ önerisi hazır. Her puanı inceleyip kendiniz onaylayın ya da değiştirin.` };
}

/**
 * The teacher's review of one attempt: a confirmed score for every written answer (AI suggestions
 * are never applied without this), optional feedback per answer and overall. Multiple-choice
 * scores stay as measured. Can be repeated to correct a review.
 */
export async function reviewQuizAttemptAction(attemptId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const teacher = await requireRole("teacher");
  if (!uuidSchema.safeParse(attemptId).success) return { error: "Deneme bulunamadı." };
  const result = await db.transaction(async (tx) => {
    const row = await ownAttempt(tx, teacher.id, attemptId);
    if (!row) return { error: "Deneme bulunamadı." };
    await tx.select({ id: quizAttempt.id }).from(quizAttempt).where(eq(quizAttempt.id, attemptId)).for("update");
    const responses = await tx.select().from(quizResponse).where(eq(quizResponse.attemptId, attemptId));
    const feedbackOf = (key: string) => String(formData.get(key) ?? "").replace(/\s+/g, " ").trim();
    const overall = feedbackOf("feedback");
    if (overall.length > QUIZ_LIMITS.feedbackMax) return { error: `Geri bildirim en fazla ${QUIZ_LIMITS.feedbackMax} karakter olabilir.` };

    const updates: { id: string; teacherScore: number | null; teacherFeedback: string | null }[] = [];
    let total = 0;
    let aiSuggested = 0;
    let changedFromAi = 0;
    for (const response of responses) {
      const feedback = feedbackOf(`feedback.${response.id}`);
      if (feedback.length > QUIZ_LIMITS.feedbackMax) return { error: `Geri bildirim en fazla ${QUIZ_LIMITS.feedbackMax} karakter olabilir.` };
      if (response.itemType === "multiple_choice") {
        total += response.autoScore ?? 0;
        updates.push({ id: response.id, teacherScore: null, teacherFeedback: feedback || null });
        continue;
      }
      const score = parseTeacherScore(String(formData.get(`score.${response.id}`) ?? ""), response.maxScore);
      if (score === null) return { error: `Her yazılı yanıt için 0 ile ${String(response.maxScore).replace(".", ",")} arasında (0,5'lik adımlarla) bir puan girin.` };
      if (response.aiScore !== null) {
        aiSuggested++;
        if (response.aiScore !== score) changedFromAi++;
      }
      total += score;
      updates.push({ id: response.id, teacherScore: score, teacherFeedback: feedback || null });
    }
    const now = new Date();
    for (const u of updates) {
      await tx
        .update(quizResponse)
        .set({ teacherScore: u.teacherScore, teacherFeedback: u.teacherFeedback, confirmedAt: now, confirmedById: teacher.id })
        .where(eq(quizResponse.id, u.id));
    }
    await tx
      .update(quizAttempt)
      .set({ status: "scored", finalScore: total, feedback: overall || null, reviewedAt: now, reviewedById: teacher.id })
      .where(eq(quizAttempt.id, attemptId));
    await recordAudit(tx, {
      actorId: teacher.id,
      action: "quiz_attempt.review",
      targetType: "quiz_attempt",
      targetId: attemptId,
      details: {
        quizId: row.attempt.quizId,
        written: updates.filter((u) => u.teacherScore !== null).length,
        aiSuggested,
        changedFromAi,
        rereview: row.attempt.reviewedAt !== null,
      },
    });
    return { classroomId: row.attempt.classroomId, quizId: row.attempt.quizId };
  });
  if ("error" in result) return { error: result.error };
  refresh();
  return { success: "Değerlendirme kaydedildi. Öğrenci, paylaşım ayarına göre sonucu görür." };
}

