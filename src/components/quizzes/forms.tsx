"use client";

import { SparklesIcon } from "lucide-react";
import { useActionState, useId, useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { NativeSelect } from "@/components/forms/native-select";
import { SubmitButton } from "@/components/forms/submit-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { type ActionState, initialActionState } from "@/lib/action-state";
import { GRADES, SUBJECTS, SUBJECT_LABELS } from "@/lib/persona";
import {
  QUIZ_ITEM_TYPES,
  QUIZ_ITEM_TYPE_LABELS,
  QUIZ_LIMITS,
  type QuizItemType,
  RELEASE_MODES,
  RELEASE_MODE_LABELS,
  REVIEW_POLICIES,
  REVIEW_POLICY_LABELS,
  type StudentQuizItem,
} from "@/lib/quiz";
import {
  draftQuizItemsAction,
  reviewQuizAttemptAction,
  saveQuizItemAction,
  submitQuizAction,
} from "@/server/actions/quizzes";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

function useToastAction(action: Action) {
  return useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await action(prev, formData);
    if (result.success) toast.success(result.success);
    return result;
  }, initialActionState);
}

function Select({ label, name, value, children }: { label: string; name: string; value: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect id={id} name={name} defaultValue={value}>
        {children}
      </NativeSelect>
    </div>
  );
}

function Area({ label, name, value, rows = 3, maxLength, hint }: { label: string; name: string; value: string; rows?: number; maxLength: number; hint?: string }) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Textarea id={id} name={name} rows={rows} maxLength={maxLength} defaultValue={value} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Title, objective, topic, grade, settings and the linked assignment (new quiz or draft). */
export function QuizMetaForm({
  action,
  defaults,
  assignments,
  submitLabel,
}: {
  action: Action;
  defaults: Record<string, string>;
  assignments: { id: string; title: string }[];
  submitLabel: string;
}) {
  const [state, formAction] = useToastAction(action);
  const values = state.values ?? defaults;
  const prefix = useId();
  return (
    <form action={formAction} className="grid gap-4" data-testid="quiz-meta-form">
      <FormAlert state={state} />
      <Field id={`${prefix}-title`} label="Başlık" name="title" defaultValue={values.title} maxLength={160} required errors={state.fieldErrors?.title} />
      <Area label="Öğrenme hedefi" name="learningObjective" value={values.learningObjective} maxLength={500} hint="Bu değerlendirme neyi ölçüyor? Öğrenciler de görür." />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field id={`${prefix}-topic`} label="Konu" name="topic" defaultValue={values.topic} maxLength={200} required errors={state.fieldErrors?.topic} />
        <Select label="Ders" name="subject" value={values.subject}>
          {SUBJECTS.map((s) => (
            <option key={s} value={s}>
              {SUBJECT_LABELS[s]}
            </option>
          ))}
        </Select>
        <Select label="Sınıf düzeyi" name="gradeLevel" value={values.gradeLevel}>
          {GRADES.map((g) => (
            <option key={g} value={g}>
              {g}. sınıf
            </option>
          ))}
        </Select>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Select label="Deneme hakkı" name="maxAttempts" value={values.maxAttempts}>
          {Array.from({ length: QUIZ_LIMITS.maxAttempts }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </Select>
        <Select label="Puan ve geri bildirim ne zaman görünsün?" name="releaseMode" value={values.releaseMode}>
          {RELEASE_MODES.map((m) => (
            <option key={m} value={m}>
              {RELEASE_MODE_LABELS[m]}
            </option>
          ))}
        </Select>
        <Select label="Öğrenci neleri inceleyebilir?" name="reviewPolicy" value={values.reviewPolicy}>
          {REVIEW_POLICIES.map((p) => (
            <option key={p} value={p}>
              {REVIEW_POLICY_LABELS[p]}
            </option>
          ))}
        </Select>
      </div>
      <Select label="Bağlı ödev (isteğe bağlı)" name="assignmentId" value={values.assignmentId}>
        <option value="">Ödeve bağlı değil</option>
        {assignments.map((a) => (
          <option key={a.id} value={a.id}>
            {a.title}
          </option>
        ))}
      </Select>
      {state.error && state.fieldErrors && <p className="text-xs text-destructive">{Object.values(state.fieldErrors).flat()[0]}</p>}
      <div>
        <SubmitButton>{submitLabel}</SubmitButton>
      </div>
    </form>
  );
}

/** Adds or edits one question; the fields follow the question type. */
export function QuizItemForm({
  quizId,
  revision,
  itemId,
  values: initial,
  submitLabel,
}: {
  quizId: string;
  revision: number;
  itemId?: string;
  values: Record<string, string>;
  submitLabel: string;
}) {
  const [state, formAction] = useToastAction(saveQuizItemAction.bind(null, quizId, revision));
  const values = state.error && state.values ? state.values : initial;
  const [type, setType] = useState<QuizItemType>(values.type as QuizItemType);
  const id = useId();
  const written = type !== "multiple_choice";
  return (
    <form action={formAction} className="grid gap-3" data-testid={itemId ? "quiz-item-edit-form" : "quiz-item-add-form"}>
      <FormAlert state={state} />
      {itemId && <input type="hidden" name="itemId" value={itemId} />}
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-type`}>Soru türü</Label>
        <NativeSelect id={`${id}-type`} name="type" value={type} onChange={(e) => setType(e.target.value as QuizItemType)} className="max-w-sm">
          {QUIZ_ITEM_TYPES.map((t) => (
            <option key={t} value={t}>
              {QUIZ_ITEM_TYPE_LABELS[t]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <Area label="Soru metni" name="prompt" value={values.prompt} rows={3} maxLength={QUIZ_LIMITS.promptMax} />
      {!written ? (
        <>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Seçenekler (en az 2) ve doğru cevap</legend>
            {Array.from({ length: QUIZ_LIMITS.maxOptions }, (_, i) => i + 1).map((n) => (
              <div key={n} className="flex items-center gap-2">
                <input type="radio" name="correct" value={n} defaultChecked={values.correct === String(n)} aria-label={`${n}. seçenek doğru`} />
                <input
                  name={`option${n}`}
                  defaultValue={values[`option${n}`]}
                  maxLength={QUIZ_LIMITS.optionMax}
                  aria-label={`${n}. seçenek`}
                  className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-transparent px-2.5 text-base md:text-sm"
                />
              </div>
            ))}
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
            <Field id={`${id}-points`} label="Puan" name="points" type="number" min={1} max={QUIZ_LIMITS.maxItemPoints} defaultValue={values.points} />
            <Area label="Açıklama (öğrenci, inceleme ayarı izin verirse sonuçlardan sonra görür)" name="explanation" value={values.explanation} rows={2} maxLength={QUIZ_LIMITS.explanationMax} />
          </div>
        </>
      ) : (
        <>
          <Area
            label="Değerlendirme ölçütleri (rubrik): her satıra “puan | ölçüt”"
            name="criteria"
            value={values.criteria}
            rows={4}
            maxLength={2000}
            hint="Örn. “2 | Kırılmayı ışığın hızındaki değişimle açıklar”. Sorunun en yüksek puanı ölçüt puanlarının toplamıdır."
          />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="criteriaVisible" defaultChecked={values.criteriaVisible === "on"} />
            Ölçütleri (puanlar olmadan) öğrencilere soruyla birlikte göster
          </label>
          <Area label="Örnek yanıt (yalnızca sizin için; öğrencilere gösterilmez)" name="modelAnswer" value={values.modelAnswer} rows={3} maxLength={QUIZ_LIMITS.modelAnswerMax} />
        </>
      )}
      <div>
        <SubmitButton>{submitLabel}</SubmitButton>
      </div>
    </form>
  );
}

/** Asks the AI for question drafts; they stay unapproved until the teacher approves each one. */
export function AiDraftForm({ quizId, revision }: { quizId: string; revision: number }) {
  const [state, formAction] = useToastAction(draftQuizItemsAction.bind(null, quizId, revision));
  const id = useId();
  return (
    <form action={formAction} className="grid gap-3" data-testid="quiz-ai-draft-form">
      <FormAlert state={state} />
      <div className="grid gap-3 sm:grid-cols-3">
        {QUIZ_ITEM_TYPES.map((t) => (
          <div key={t} className="grid gap-1.5">
            <Label htmlFor={`${id}-${t}`}>{QUIZ_ITEM_TYPE_LABELS[t]}</Label>
            <input
              id={`${id}-${t}`}
              name={`count.${t}`}
              type="number"
              min={0}
              max={5}
              defaultValue={t === "multiple_choice" ? 2 : 1}
              className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-base md:text-sm"
            />
          </div>
        ))}
      </div>
      <div>
        <SubmitButton variant="outline">
          <SparklesIcon aria-hidden />
          Taslak soru iste
        </SubmitButton>
      </div>
    </form>
  );
}

export type ReviewItem = {
  responseId: string;
  number: number;
  type: QuizItemType;
  maxScore: number;
  autoScore: number | null;
  aiScore: number | null;
  aiFeedback: string | null;
  teacherScore: number | null;
  teacherFeedback: string | null;
};

const fmt = (n: number) => String(n).replace(".", ",");

/**
 * The teacher's review: a score for every written answer (empty until the teacher enters or
 * applies one), optional feedback per answer and overall. AI suggestions are only shown beside.
 */
export function AttemptReviewForm({ attemptId, items, feedback }: { attemptId: string; items: ReviewItem[]; feedback: string | null }) {
  const [state, formAction] = useToastAction(reviewQuizAttemptAction.bind(null, attemptId));
  const [scores, setScores] = useState<Record<string, string>>(
    Object.fromEntries(items.map((i) => [i.responseId, i.teacherScore === null ? "" : fmt(i.teacherScore)])),
  );
  const [notes, setNotes] = useState<Record<string, string>>(Object.fromEntries(items.map((i) => [i.responseId, i.teacherFeedback ?? ""])));
  const id = useId();
  return (
    <form action={formAction} className="grid gap-4" data-testid="quiz-review-form">
      <FormAlert state={state} />
      {items.map((item) => (
        <fieldset key={item.responseId} className="grid gap-2 rounded-lg border p-3" data-testid={`review-item-${item.number}`}>
          <legend className="px-1 text-sm font-medium">
            {item.number}. soru · {QUIZ_ITEM_TYPE_LABELS[item.type]}
          </legend>
          {item.type === "multiple_choice" ? (
            <p className="text-sm">
              Otomatik puan (ölçülen): <strong>{fmt(item.autoScore ?? 0)}</strong> / {fmt(item.maxScore)}
            </p>
          ) : (
            <>
              {item.aiScore !== null && (
                <div className="grid gap-1 rounded-md border border-dashed p-2 text-sm" data-testid="ai-suggestion">
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary">Yapay zekâ önerisi · onay gerekir</Badge>
                    {fmt(item.aiScore)} / {fmt(item.maxScore)}
                  </span>
                  {item.aiFeedback && <span className="text-muted-foreground">{item.aiFeedback}</span>}
                  {/* Two separate, explicit shortcuts: nothing from the AI reaches the student unless the teacher adopts it and saves. */}
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" size="xs" onClick={() => setScores((s) => ({ ...s, [item.responseId]: fmt(item.aiScore!) }))}>
                      Puan önerisini forma aktar
                    </Button>
                    {item.aiFeedback && (
                      <Button type="button" variant="outline" size="xs" onClick={() => setNotes((n) => ({ ...n, [item.responseId]: item.aiFeedback! }))}>
                        Geri bildirim önerisini forma aktar
                      </Button>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground">Aktarılan değerler siz kaydedene kadar onaylanmış sayılmaz; kaydetmeden önce kontrol edin.</span>
                </div>
              )}
              <div className="grid gap-1.5 sm:max-w-48">
                <Label htmlFor={`${id}-score-${item.responseId}`}>Öğretmen puanı (0–{fmt(item.maxScore)})</Label>
                <input
                  id={`${id}-score-${item.responseId}`}
                  name={`score.${item.responseId}`}
                  inputMode="decimal"
                  required
                  value={scores[item.responseId]}
                  onChange={(e) => setScores((s) => ({ ...s, [item.responseId]: e.target.value }))}
                  className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-base md:text-sm"
                />
              </div>
            </>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-fb-${item.responseId}`}>Bu soru için geri bildirim (isteğe bağlı)</Label>
            <Textarea
              id={`${id}-fb-${item.responseId}`}
              name={`feedback.${item.responseId}`}
              rows={2}
              maxLength={QUIZ_LIMITS.feedbackMax}
              value={notes[item.responseId]}
              onChange={(e) => setNotes((n) => ({ ...n, [item.responseId]: e.target.value }))}
            />
          </div>
        </fieldset>
      ))}
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-overall`}>Genel geri bildirim (isteğe bağlı)</Label>
        <Textarea id={`${id}-overall`} name="feedback" rows={3} maxLength={QUIZ_LIMITS.feedbackMax} defaultValue={feedback ?? ""} />
      </div>
      <div>
        <SubmitButton>Puanları onayla ve kaydet</SubmitButton>
      </div>
    </form>
  );
}

/** The student's answers, sent all at once; the server checks and scores them. */
export function TakeQuizForm({ quizId, versionId, items }: { quizId: string; versionId: string; items: StudentQuizItem[] }) {
  const [state, formAction] = useActionState(submitQuizAction.bind(null, quizId), initialActionState);
  const id = useId();
  return (
    <form action={formAction} className="grid gap-4" data-testid="quiz-take-form">
      <input type="hidden" name="versionId" value={versionId} />
      {items.map((item, index) => (
        <fieldset key={item.id} className="grid gap-2 rounded-lg border p-3">
          <legend className="px-1 text-sm font-medium">
            {index + 1}. soru · {QUIZ_ITEM_TYPE_LABELS[item.type]} · {fmt(item.maxScore)} puan
          </legend>
          <p className="whitespace-pre-line text-sm">{item.prompt}</p>
          {item.options ? (
            <div className="grid gap-1.5" role="radiogroup" aria-label={`${index + 1}. soru seçenekleri`}>
              {item.options.map((option) => (
                <label key={option.id} className="flex items-start gap-2 text-sm">
                  <input type="radio" name={`answer.${item.id}`} value={option.id} className="mt-1" />
                  {option.text}
                </label>
              ))}
            </div>
          ) : (
            <>
              {item.criteria && (
                <ul className="list-disc pl-5 text-xs text-muted-foreground">
                  {item.criteria.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              )}
              <Label htmlFor={`${id}-${item.id}`} className="sr-only">
                {index + 1}. soru yanıtın
              </Label>
              <Textarea id={`${id}-${item.id}`} name={`answer.${item.id}`} rows={item.type === "teach_back" ? 6 : 3} maxLength={QUIZ_LIMITS.answerMax} />
            </>
          )}
        </fieldset>
      ))}
      <FormAlert state={state} />
      <div>
        <SubmitButton>Yanıtlarımı gönder</SubmitButton>
      </div>
    </form>
  );
}
