"use client";

import { LockIcon } from "lucide-react";
import Link from "next/link";
import { useActionState, useId } from "react";
import { RobotFace } from "@/components/companion/robot-face";
import { Field, FieldError } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { NativeSelect } from "@/components/forms/native-select";
import { SubmitButton } from "@/components/forms/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { type ActionState, initialActionState } from "@/lib/action-state";
import {
  ANSWER_POLICIES,
  ANSWER_POLICY_LABELS,
  AVATAR_LABELS,
  GRADES,
  LANGUAGE_LABELS,
  MAX_HINTS,
  MAX_TEACHER_INSTRUCTIONS,
  METHOD_LABELS,
  PERSONA_AVATARS,
  PERSONA_LANGUAGES,
  PERSONA_TONES,
  QUESTION_FREQUENCIES,
  QUESTION_FREQUENCY_LABELS,
  RESPONSE_LENGTHS,
  RESPONSE_LENGTH_LABELS,
  SUBJECTS,
  SUBJECT_LABELS,
  TEACHING_METHODS,
  TONE_LABELS,
} from "@/lib/persona";
import { ROBOT_VOICES } from "@/lib/robot-config";

type Props = {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  /** Flat field values (personaFormDefaults). */
  defaults: Record<string, string>;
  /** Template key when starting from a ready-made persona (recorded in the audit log). */
  template?: string;
  submitLabel: string;
  cancelHref: string;
};

function TextArea({
  id,
  name,
  label,
  hint,
  rows = 3,
  maxLength,
  value,
  errors,
}: {
  id: string;
  name: string;
  label: string;
  hint?: string;
  rows?: number;
  maxLength: number;
  value: string;
  errors?: string[];
}) {
  const invalid = Boolean(errors?.length);
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Textarea
        id={id}
        name={name}
        rows={rows}
        maxLength={maxLength}
        defaultValue={value}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error` : hint ? `${id}-hint` : undefined}
      />
      {hint && !invalid && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      <FieldError id={`${id}-error`} errors={errors} />
    </div>
  );
}

function Select({
  id,
  name,
  label,
  value,
  options,
  errors,
}: {
  id: string;
  name: string;
  label: string;
  value: string;
  options: { value: string; label: string }[];
  errors?: string[];
}) {
  return (
    <div className="grid content-start gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect id={id} name={name} defaultValue={value} aria-invalid={errors?.length ? true : undefined}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </NativeSelect>
      <FieldError id={`${id}-error`} errors={errors} />
    </div>
  );
}

const choices = <T extends string>(values: readonly T[], labels: Record<T, string>) =>
  values.map((value) => ({ value, label: labels[value] }));

/**
 * The persona editor. Character (look and personality), teaching strategy and scope are separate
 * sections and separate parts of the stored config: any character works with any method.
 */
export function PersonaForm({ action, defaults, template, submitLabel, cancelHref }: Props) {
  const [state, formAction] = useActionState(action, initialActionState);
  // Pages stay mounted (hidden) after navigation, so the "new" and "edit" forms can coexist:
  // ids must be unique per form or labels would point at the hidden one.
  const uid = useId();
  const id = (name: string) => `${uid}${name}`;
  const v = state.values ?? defaults;
  const e = state.fieldErrors ?? {};
  const subjects = new Set((v.subjects ?? "").split(",").filter(Boolean));

  return (
    <form action={formAction} className="grid gap-6" noValidate>
      <FormAlert state={state} />
      {template && <input type="hidden" name="template" value={template} />}

      <Card>
        <CardHeader>
          <CardTitle>1. Karakter</CardTitle>
          <CardDescription>
            Robotun adı, görünümü, sesi ve konuşma tarzı. Öğretim yönteminden bağımsızdır; istediğiniz karakteri
            istediğiniz yöntemle kullanabilirsiniz.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5">
          <Field id={id("name")} label="Persona adı" name="name" required maxLength={60} defaultValue={v.name} errors={e.name} />
          <TextArea
            id={id("description")}
            name="description"
            label="Kısa açıklama (isteğe bağlı)"
            hint="Öğrencilere persona hakkında gösterilebilecek bir cümle."
            rows={2}
            maxLength={300}
            value={v.description ?? ""}
            errors={e.description}
          />
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Görünüm</legend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {PERSONA_AVATARS.map((avatar) => (
                <label
                  key={avatar}
                  className="grid cursor-pointer gap-1.5 rounded-xl border p-2 text-center text-xs has-[:checked]:border-primary has-[:checked]:ring-2 has-[:checked]:ring-primary/30 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50"
                >
                  <input type="radio" name="avatar" value={avatar} defaultChecked={v.avatar === avatar} className="sr-only" />
                  <RobotFace emotion="happy" phase="idle" look={avatar} className="rounded-lg" />
                  {AVATAR_LABELS[avatar]}
                </label>
              ))}
            </div>
            <FieldError id={id("avatar-error")} errors={e.avatar} />
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-3">
            <Select id={id("voice")} name="voice" label="Ses (sesli yanıtlarda)" value={v.voice} options={ROBOT_VOICES.map((x) => ({ value: x, label: x }))} errors={e.voice} />
            <Select id={id("tone")} name="tone" label="İletişim tonu" value={v.tone} options={choices(PERSONA_TONES, TONE_LABELS)} errors={e.tone} />
            <Select id={id("language")} name="language" label="Dil" value={v.language} options={choices(PERSONA_LANGUAGES, LANGUAGE_LABELS)} errors={e.language} />
          </div>
          <TextArea
            id={id("personality")}
            name="personality"
            label="Kişilik özellikleri"
            hint="ör. Meraklı, sabırlı, esprili ama ciddi."
            maxLength={500}
            value={v.personality ?? ""}
            errors={e.personality}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>2. Öğretim stratejisi</CardTitle>
          <CardDescription>Robotun nasıl öğrettiği: yöntem, ipucu ve cevap politikası, soru ve yanıt uzunluğu.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5">
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Öğretim yöntemi</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {TEACHING_METHODS.map((method) => (
                <label
                  key={method}
                  className="flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-muted/50"
                >
                  <input type="radio" name="method" value={method} defaultChecked={v.method === method} className="mt-0.5 accent-primary" />
                  <span className="grid gap-0.5">
                    <span className="font-medium">{METHOD_LABELS[method].label}</span>
                    <span className="text-xs text-muted-foreground">{METHOD_LABELS[method].description}</span>
                  </span>
                </label>
              ))}
            </div>
            <FieldError id={id("method-error")} errors={e.method} />
          </fieldset>
          <TextArea
            id={id("learningGoal")}
            name="learningGoal"
            label="Öğrenme hedefi (isteğe bağlı)"
            hint="ör. Öğrenci bir fonksiyonun artan ve azalan aralıklarını grafikten okuyabilir."
            rows={2}
            maxLength={500}
            value={v.learningGoal ?? ""}
            errors={e.learningGoal}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              id={id("hintLimit")}
              label="İpucu sınırı (aynı soru için)"
              name="hintLimit"
              type="number"
              min={0}
              max={MAX_HINTS}
              defaultValue={v.hintLimit}
              errors={e.hintLimit}
              hint={`0-${MAX_HINTS} arası. 0: ipucu yok, yalnızca yönlendirici sorular.`}
            />
            <Select id={id("answerPolicy")} name="answerPolicy" label="Cevap açıklama politikası" value={v.answerPolicy} options={choices(ANSWER_POLICIES, ANSWER_POLICY_LABELS)} errors={e.answerPolicy} />
            <Select id={id("questionFrequency")} name="questionFrequency" label="Öğrenciye soru sorma sıklığı" value={v.questionFrequency} options={choices(QUESTION_FREQUENCIES, QUESTION_FREQUENCY_LABELS)} errors={e.questionFrequency} />
            <Select id={id("responseLength")} name="responseLength" label="Yanıt uzunluğu" value={v.responseLength} options={choices(RESPONSE_LENGTHS, RESPONSE_LENGTH_LABELS)} errors={e.responseLength} />
          </div>
          <div className="grid gap-2">
            <TextArea
              id={id("teacherInstructions")}
              name="teacherInstructions"
              label="Ek öğretmen talimatı (isteğe bağlı)"
              rows={4}
              maxLength={MAX_TEACHER_INSTRUCTIONS}
              value={v.teacherInstructions ?? ""}
              errors={e.teacherInstructions}
            />
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <LockIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              Platform kuralları (yaşa uygunluk, gizlilik, güvenlik, kimlik ve yetki) her zaman bu talimattan önce gelir;
              talimat bu kuralları değiştiremez. Talimat yalnızca öğretim tarzını belirler.
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>3. Kapsam</CardTitle>
          <CardDescription>Personanın hangi dersler ve sınıf düzeyleri için tasarlandığı.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5">
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Dersler</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {SUBJECTS.map((subject) => (
                <label key={subject} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="subjects" value={subject} defaultChecked={subjects.has(subject)} className="accent-primary" />
                  {SUBJECT_LABELS[subject]}
                </label>
              ))}
            </div>
            <FieldError id={id("subjects-error")} errors={e.subjects} />
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-3">
            <Select id={id("gradeMin")} name="gradeMin" label="En düşük sınıf" value={v.gradeMin} options={GRADES.map((g) => ({ value: String(g), label: `${g}. sınıf` }))} errors={e.gradeMin} />
            <Select id={id("gradeMax")} name="gradeMax" label="En yüksek sınıf" value={v.gradeMax} options={GRADES.map((g) => ({ value: String(g), label: `${g}. sınıf` }))} errors={e.gradeMax} />
            <Field id={id("topic")} label="Konu (isteğe bağlı)" name="topic" maxLength={200} defaultValue={v.topic} errors={e.topic} />
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-2">
        <SubmitButton>{submitLabel}</SubmitButton>
        <Link href={cancelHref} className={buttonVariants({ variant: "outline" })}>
          Vazgeç
        </Link>
      </div>
    </form>
  );
}
