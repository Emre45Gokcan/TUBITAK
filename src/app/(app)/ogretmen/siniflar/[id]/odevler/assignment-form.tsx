"use client";

import { ExternalLinkIcon, ImageIcon, InfoIcon, SparklesIcon } from "lucide-react";
import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { Field, FieldError } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { NativeSelect } from "@/components/forms/native-select";
import { SubmitButton } from "@/components/forms/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { type ActionState, initialActionState } from "@/lib/action-state";
import { PERSONALIZATION_LABELS, PERSONALIZATION_MODES } from "@/lib/assessment";
import { ASSIGNMENT_MAX_INSTRUCTIONS } from "@/lib/assignment";
import {
  ANSWER_POLICIES,
  ANSWER_POLICY_LABELS,
  GRADES,
  MAX_HINTS,
  RESPONSE_LENGTHS,
  RESPONSE_LENGTH_LABELS,
  SUBJECTS,
  SUBJECT_LABELS,
} from "@/lib/persona";

export type VersionOption = { id: string; label: string };

type Props = {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  defaults: Record<string, string>;
  versions: VersionOption[];
  submitLabel: string;
  cancelHref: string;
  /** Photo uploads are switched on for this environment (platform gate and storage). */
  imagesAvailable: boolean;
  /** Results-based help: allowed on this platform, and switched on for the class. */
  personalization: { gate: boolean; classEnabled: boolean };
};

type FieldProps = { id: string; name: string; label: string; value: string; errors?: string[] };

function TextArea({ id, name, label, value, errors, rows, maxLength, hint }: FieldProps & { rows: number; maxLength: number; hint?: string }) {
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
  errors,
  options,
  hint,
  onChange,
}: FieldProps & { options: { value: string; label: string }[]; hint?: string; onChange?: (value: string) => void }) {
  const invalid = Boolean(errors?.length);
  return (
    <div className="grid content-start gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {/* min-w-0: long option labels must not push the select out of its grid column. */}
      <NativeSelect
        id={id}
        name={name}
        defaultValue={value}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error` : hint ? `${id}-hint` : undefined}
        onChange={onChange ? (event) => onChange(event.target.value) : undefined}
        className="w-full min-w-0"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </NativeSelect>
      {hint && !invalid && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      <FieldError id={`${id}-error`} errors={errors} />
    </div>
  );
}

/** Assignment editor: what the students work on, which persona version helps, and the help rules. */
export function AssignmentForm({ action, defaults, versions, submitLabel, cancelHref, imagesAvailable, personalization }: Props) {
  const [state, formAction] = useActionState(action, initialActionState);
  // Unique ids: an earlier form can stay mounted (hidden) after navigation.
  const uid = useId();
  const id = (name: string) => `${uid}${name}`;
  const v = state.values ?? defaults;
  const e = state.fieldErrors ?? {};
  const field = (name: string) => ({ id: id(name), name, value: v[name] ?? "", errors: e[name] });
  // Tracks the persona select so "preview" opens the version that is selected right now.
  const [chosenVersion, setChosenVersion] = useState(v.personaVersionId ?? "");
  const previewVersion = versions.some((o) => o.id === chosenVersion) ? chosenVersion : versions[0]?.id;

  return (
    <form action={formAction} className="grid gap-6" noValidate>
      <FormAlert state={state} />

      <Card>
        <CardHeader>
          <CardTitle>1. Ödev</CardTitle>
          <CardDescription>Öğrencilerin göreceği başlık, yönerge ve hedef.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5">
          <Field id={id("title")} label="Başlık" name="title" required maxLength={160} defaultValue={v.title} errors={e.title} />
          <TextArea {...field("instructions")} label="Yönerge" rows={5} maxLength={ASSIGNMENT_MAX_INSTRUCTIONS} hint="Öğrencilere gösterilir ve robota bağlam olarak verilir." />
          <TextArea {...field("learningObjective")} label="Öğrenme hedefi" rows={2} maxLength={500} hint="ör. Öğrenci doğrusal bir fonksiyonun eğimini grafikten bulabilir." />
          <div className="grid gap-4 sm:grid-cols-3">
            <Select {...field("subject")} label="Ders" options={SUBJECTS.map((s) => ({ value: s, label: SUBJECT_LABELS[s] }))} />
            <Select {...field("gradeLevel")} label="Sınıf düzeyi" options={GRADES.map((g) => ({ value: String(g), label: `${g}. sınıf` }))} />
            <Field id={id("topic")} label="Konu (isteğe bağlı)" name="topic" maxLength={200} defaultValue={v.topic} errors={e.topic} />
          </div>
          <Field
            id={id("dueAt")}
            label="Teslim tarihi (isteğe bağlı, Türkiye saati)"
            name="dueAt"
            type="datetime-local"
            defaultValue={v.dueAt}
            errors={e.dueAt}
            hint="Bilgi amaçlıdır: tarih geçince öğrenciler robotla çalışmaya devam edebilir."
            className="max-w-xs"
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>2. Persona ve yardım kuralları</CardTitle>
          <CardDescription>
            Ödev seçtiğiniz yayımlanmış persona sürümüne bağlanır. Personanın yeni bir sürümünü yayımlamak bu ödevi
            değiştirmez; yeni sürümü kullanmak için burada açıkça seçmeniz gerekir.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5">
          {versions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Yayımlanmış bir personanız yok.{" "}
              <Link href="/ogretmen/personalar" className="underline underline-offset-2">
                Personalar
              </Link>{" "}
              sayfasında hazır bir personayı kopyalayıp yayımlayın.
            </p>
          ) : (
            <div className="grid gap-2">
              <Select
                {...field("personaVersionId")}
                label="Web robotunun personası"
                hint="Öğrenciler bu ödevin sayfasında robotu açınca robot bu persona sürümüyle konuşur."
                options={versions.map((o) => ({ value: o.id, label: o.label }))}
                onChange={setChosenVersion}
              />
              {previewVersion && (
                <div>
                  <Link
                    href={`/ogretmen/personalar/onizle?persona=version:${previewVersion}`}
                    target="_blank"
                    rel="noopener"
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                  >
                    <ExternalLinkIcon aria-hidden />
                    Seçili personayı dene
                    <span className="sr-only"> (yeni sekmede açılır; bu form kaybolmaz)</span>
                  </Link>
                </div>
              )}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            <Select
              {...field("hintLimit")}
              label="İpucu sınırı"
              options={[
                { value: "", label: "Personanın ayarı" },
                ...Array.from({ length: MAX_HINTS + 1 }, (_, n) => ({ value: String(n), label: n === 0 ? "0 (ipucu yok)" : String(n) })),
              ]}
            />
            <Select
              {...field("answerPolicy")}
              label="Cevap açıklama politikası"
              options={[{ value: "", label: "Personanın ayarı" }, ...ANSWER_POLICIES.map((p) => ({ value: p, label: ANSWER_POLICY_LABELS[p] }))]}
            />
            <Select
              {...field("responseLength")}
              label="Yanıt uzunluğu"
              options={[{ value: "", label: "Personanın ayarı" }, ...RESPONSE_LENGTHS.map((l) => ({ value: l, label: RESPONSE_LENGTH_LABELS[l] }))]}
            />
          </div>
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            İpucu sınırı ve cevap politikası yapay zekâya verilen talimatlardır. Sunucu ipuçlarını sayamaz ve verilen bir
            cevabı tespit edemez; yapay zekâ bu kurallara çoğunlukla uyar ama bu garanti değildir. Öğrenci yeni bir konuşma
            başlatırsa ipucu sayımı da baştan başlar.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>3. Fotoğraflar</CardTitle>
          <CardDescription>
            Öğrenciler ödev sorusunun, bir şeklin, grafiğin ya da el yazısıyla çözümlerinin fotoğrafını robota
            gönderebilir. Kapalıyken yalnızca yazı ve ses kullanılır.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm">
          {/* Re-mounted with the submitted value after an error (defaultChecked is read once). */}
          <label key={v.imagesEnabled ?? ""} className="flex items-start gap-2 rounded-lg border p-3">
            <input
              type="checkbox"
              name="imagesEnabled"
              defaultChecked={v.imagesEnabled === "on"}
              className="mt-0.5 accent-primary"
              aria-describedby={id("imagesEnabled-hint")}
            />
            <span className="grid gap-0.5">
              <span className="font-medium">Öğrenciler bu ödevde fotoğraf gönderebilir</span>
              <span id={id("imagesEnabled-hint")} className="text-xs text-muted-foreground">
                Mesaj başına bir fotoğraf (JPEG, PNG veya WebP, en fazla 2 MB). Konum ve kamera bilgileri silinerek
                saklanır; konuşmayla aynı süre tutulur ve konuşmayla birlikte silinir.
              </span>
            </span>
          </label>
          {!imagesAvailable && (
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <ImageIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              Fotoğraf yükleme bu ortamda henüz açılmadı; ayar kaydedilir ama öğrenciler fotoğraf gönderemez.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <SparklesIcon className="size-4" aria-hidden />
            4. Ölçme sonuçlarıyla kişiselleştirme
          </CardTitle>
          <CardDescription>
            Açıkken robot, yazışan öğrencinin bu ödevin dersindeki (ve konu girdiyseniz o konudaki) en fazla 5 son
            sonucunu yalnızca konu, tarih ve sonuç aralığı olarak alır; açıklamanın düzeyini buna göre seçer, seçtiğiniz
            öğretim yöntemine ve yardım kurallarına uyar. Ad, puan ve başka öğrencilerin sonuçları gönderilmez. Öğrenciler
            ödev sayfasında bilgilendirilir.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          <div className="max-w-md">
            <Select
              {...field("personalization")}
              label="Kişiselleştirme"
              options={PERSONALIZATION_MODES.map((m) => ({ value: m, label: PERSONALIZATION_LABELS[m] }))}
            />
          </div>
          {(!personalization.gate || !personalization.classEnabled) && (
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {!personalization.gate
                ? "Bu ortamda platform düzeyinde kapalı; ayar kaydedilir ama robota sonuç gönderilmez."
                : "Sınıfın kişiselleştirme ayarı kapalı (Ölçme sonuçları sayfası); açılana kadar bu ödevde de kullanılmaz."}
            </p>
          )}
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-2">
        <SubmitButton disabled={versions.length === 0}>{submitLabel}</SubmitButton>
        <Link href={cancelHref} className={buttonVariants({ variant: "outline" })}>
          Vazgeç
        </Link>
      </div>
    </form>
  );
}
