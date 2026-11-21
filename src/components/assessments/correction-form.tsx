"use client";

import { useActionState, useId } from "react";
import { toast } from "sonner";
import { FieldError } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { SubmitButton } from "@/components/forms/submit-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type ActionState, initialActionState } from "@/lib/action-state";
import { correctAssessmentAction } from "@/server/actions/assessments";

type Values = { title: string; topic: string; score: string; maxScore: string; date: string };

/** Corrects one result; the reason and the previous values go to the record's history. */
export function CorrectionForm({ recordId, current }: { recordId: string; current: Values }) {
  const [state, formAction] = useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await correctAssessmentAction(recordId, prev, formData);
    if (result.success) toast.success(result.success);
    return result;
  }, initialActionState);
  const uid = useId();
  const v = { ...current, reason: "", ...state.values };
  const e = state.fieldErrors ?? {};
  const field = (name: keyof typeof v, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="grid gap-1">
      <Label htmlFor={`${uid}${name}`} className="text-xs">
        {label}
      </Label>
      <Input
        id={`${uid}${name}`}
        name={name}
        defaultValue={v[name]}
        aria-invalid={e[name] ? true : undefined}
        {...props}
      />
      <FieldError id={`${uid}${name}-error`} errors={e[name]} />
    </div>
  );
  return (
    <form action={formAction} className="grid gap-3 rounded-lg border p-3" noValidate key={state.success ?? "form"}>
      {state.error && <FormAlert state={state} />}
      <div className="grid gap-3 sm:grid-cols-2">
        {field("title", "Ölçme adı", { maxLength: 160 })}
        {field("topic", "Konu", { maxLength: 120 })}
        {field("score", "Puan", { inputMode: "decimal" })}
        {field("maxScore", "En yüksek puan", { inputMode: "decimal" })}
        {field("date", "Tarih", { type: "date" })}
        {field("reason", "Düzeltme gerekçesi", { maxLength: 300, placeholder: "ör. Okuma hatası, kâğıt yeniden kontrol edildi" })}
      </div>
      <div>
        <SubmitButton size="sm">Düzeltmeyi kaydet</SubmitButton>
      </div>
    </form>
  );
}
