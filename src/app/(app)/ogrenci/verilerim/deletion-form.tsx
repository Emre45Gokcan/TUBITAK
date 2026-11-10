"use client";

import { useActionState, useId } from "react";
import { toast } from "sonner";
import { FormAlert } from "@/components/forms/form-alert";
import { NativeSelect } from "@/components/forms/native-select";
import { SubmitButton } from "@/components/forms/submit-button";
import { Label } from "@/components/ui/label";
import { type ActionState, initialActionState } from "@/lib/action-state";
import { createDeletionRequestAction } from "@/server/actions/privacy";

export function DeletionRequestForm({
  classes,
  hasAssessments,
}: {
  classes: { id: string; name: string }[];
  hasAssessments: boolean;
}) {
  const [state, formAction] = useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await createDeletionRequestAction(prev, formData);
    if (result.success) toast.success(result.success);
    return result;
  }, initialActionState);
  const uid = useId();
  return (
    <form action={formAction} className="grid gap-3">
      {state.error && <FormAlert state={state} />}
      <div className="grid max-w-sm gap-1.5">
        <Label htmlFor={`${uid}scope`}>Kapsam</Label>
        <NativeSelect id={`${uid}scope`} name="scope" defaultValue="all">
          <option value="all">Tüm sınıflar</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              Yalnızca: {c.name}
            </option>
          ))}
        </NativeSelect>
      </div>
      {hasAssessments && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="includeAssessments" className="mt-0.5 accent-primary" />
          <span className="grid gap-0.5">
            <span>Ölçme sonuçlarımı da sil</span>
            <span className="text-xs text-muted-foreground">
              Sonuçlar okul kaydı olabilir; yönetici talebini okulun politikasına göre değerlendirir.
            </span>
          </span>
        </label>
      )}
      <div>
        <SubmitButton variant="destructive">Silme talebi gönder</SubmitButton>
      </div>
    </form>
  );
}
