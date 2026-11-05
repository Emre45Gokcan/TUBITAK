"use client";

import { useActionState, useId } from "react";
import { toast } from "sonner";
import { FieldError } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { SubmitButton } from "@/components/forms/submit-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { type ActionState, initialActionState } from "@/lib/action-state";
import { MAX_RETENTION_DAYS, MIN_RETENTION_DAYS } from "@/lib/privacy";
import { updateClassroomPrivacyAction } from "@/server/actions/privacy";

/** Admin-only: transcript access for the class's teacher, and how long conversations are kept. */
export function ClassroomPrivacyForm({
  classroomId,
  defaults,
  defaultRetentionDays,
  gateOpen,
}: {
  classroomId: string;
  defaults: { transcriptAccess: boolean; transcriptAccessBasis: string | null; retentionDays: number | null };
  defaultRetentionDays: number;
  gateOpen: boolean;
}) {
  const [state, formAction] = useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await updateClassroomPrivacyAction(classroomId, prev, formData);
    if (result.success) toast.success(result.success);
    return result;
  }, initialActionState);
  const uid = useId();
  const e = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="grid gap-4" noValidate>
      {state.error && <FormAlert state={state} />}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="transcriptAccess" defaultChecked={defaults.transcriptAccess} className="mt-0.5 accent-primary" />
        <span className="grid gap-0.5">
          <span className="font-medium">Öğretmen konuşma metinlerini okuyabilir</span>
          <span className="text-xs text-muted-foreground">
            Yalnızca okulun onaylı gizlilik politikası ve hukuki dayanağı varsa açın. Öğrencilere bildirilir; her
            okuma denetim kaydına yazılır.
            {!gateOpen && " Bu ortamda platform düzeyinde kapalı (TRANSCRIPT_ACCESS_ENABLED); açsanız da etkili olmaz."}
          </span>
        </span>
      </label>
      <div className="grid gap-1.5">
        <Label htmlFor={`${uid}basis`}>Dayanak (onaylı politika, karar no, tarih)</Label>
        <Textarea
          id={`${uid}basis`}
          name="transcriptAccessBasis"
          rows={2}
          maxLength={300}
          defaultValue={state.values?.transcriptAccessBasis ?? defaults.transcriptAccessBasis ?? ""}
          aria-invalid={e.transcriptAccessBasis ? true : undefined}
        />
        <FieldError id={`${uid}basis-error`} errors={e.transcriptAccessBasis} />
      </div>
      <div className="grid max-w-xs gap-1.5">
        <Label htmlFor={`${uid}days`}>Saklama süresi (gün)</Label>
        <Input
          id={`${uid}days`}
          name="retentionDays"
          type="number"
          min={MIN_RETENTION_DAYS}
          max={MAX_RETENTION_DAYS}
          placeholder={`Varsayılan: ${defaultRetentionDays}`}
          defaultValue={state.values?.retentionDays ?? defaults.retentionDays ?? ""}
          aria-invalid={e.retentionDays ? true : undefined}
        />
        <p className="text-xs text-muted-foreground">
          Boş bırakılırsa platform varsayılanı ({defaultRetentionDays} gün; geçici geliştirme değeri) kullanılır.
        </p>
        <FieldError id={`${uid}days-error`} errors={e.retentionDays} />
      </div>
      <div>
        <SubmitButton size="sm">Kaydet</SubmitButton>
      </div>
    </form>
  );
}
