"use client";

import { useActionState, useId } from "react";
import { toast } from "sonner";
import { FormAlert } from "@/components/forms/form-alert";
import { NativeSelect } from "@/components/forms/native-select";
import { SubmitButton } from "@/components/forms/submit-button";
import { Label } from "@/components/ui/label";
import { type ActionState, initialActionState } from "@/lib/action-state";
import { SAFEGUARDING_OUTCOMES, SAFEGUARDING_OUTCOME_LABELS, type SafeguardingSettings } from "@/lib/safeguarding";
import { reviewSafeguardingEventAction, updateSafeguardingAction } from "@/server/actions/safeguarding";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

function useToastAction(action: Action) {
  return useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await action(prev, formData);
    if (result.success) toast.success(result.success);
    return result;
  }, initialActionState);
}

/** Admin: safe replies, and human review only under the school's approved procedure. */
export function SafeguardingSettingsForm({ settings, admins }: { settings: SafeguardingSettings; admins: { id: string; name: string }[] }) {
  const [state, formAction] = useToastAction(updateSafeguardingAction);
  const id = useId();
  return (
    <form action={formAction} className="grid gap-4" data-testid="safeguarding-form">
      <FormAlert state={state} />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="safeReplies" defaultChecked={settings.safeReplies} className="mt-1" />
        <span>
          <span className="font-medium">Riskli mesajlara sabit güvenli yanıt ver (önerilir)</span>
          <span className="block text-xs text-muted-foreground">
            Eşleşen mesajda yapay zekâ ve ajan çalışmaz; öğrenci güvendiği bir yetişkine ve acil durumda 112&apos;ye
            yönlendirilir. Kapatılırsa bu mesajlar da normal sohbet akışına girer.
          </span>
        </span>
      </label>
      <fieldset className="grid gap-3 rounded-lg border p-3">
        <legend className="px-1 text-sm font-medium">İnsan incelemesi (okulun onaylı prosedürü gerekir)</legend>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="reviewEnabled" defaultChecked={settings.review.enabled} className="mt-1" />
          <span>
            Riskli mesajları belirlenen sorumluların incelemesi için kaydet
            <span className="block text-xs text-muted-foreground">
              Açılınca güvenli yanıta, okulun belirlediği bir sorumlunun mesajı görebileceği cümlesi eklenir. Kapalıyken hiçbir
              şey kaydedilmez ve yanıt kimsenin izlediğini söylemez. Dışarıya (aile, kurum) otomatik bildirim yapılmaz.
            </span>
          </span>
        </label>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-basis`}>Okulun onaylı prosedürü (ör. karar tarihi, onaylayan, belge no.)</Label>
          <textarea
            id={`${id}-basis`}
            name="basis"
            maxLength={300}
            rows={2}
            defaultValue={settings.review.basis}
            className="rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-sm"
          />
        </div>
        <fieldset className="grid gap-1">
          <legend className="mb-1 text-sm">Okulun belirlediği sorumlular (yönetici hesapları)</legend>
          {admins.map((a) => (
            <label key={a.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="reviewer" value={a.id} defaultChecked={settings.review.reviewerIds.includes(a.id)} />
              {a.name}
            </label>
          ))}
        </fieldset>
      </fieldset>
      <div>
        <SubmitButton>Kaydet</SubmitButton>
      </div>
    </form>
  );
}

/** Designated reviewer: record the outcome as a fixed code. */
export function SafeguardingReviewForm({ eventId, current }: { eventId: string; current: string | null }) {
  const [state, formAction] = useToastAction(reviewSafeguardingEventAction);
  const id = useId();
  return (
    <form action={formAction} className="grid gap-3" data-testid="safeguarding-review-form">
      <FormAlert state={state} />
      <input type="hidden" name="eventId" value={eventId} />
      <div className="grid gap-1.5 sm:max-w-sm">
        <Label htmlFor={`${id}-outcome`}>İnceleme sonucu</Label>
        <NativeSelect id={`${id}-outcome`} name="outcome" defaultValue={current ?? "student_supported"}>
          {SAFEGUARDING_OUTCOMES.map((o) => (
            <option key={o} value={o}>
              {SAFEGUARDING_OUTCOME_LABELS[o]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <p className="text-xs text-muted-foreground">Ayrıntılı notları okulun kendi kayıt sisteminde tutun; burada yalnızca sonuç kodu saklanır.</p>
      <div>
        <SubmitButton>Sonucu kaydet</SubmitButton>
      </div>
    </form>
  );
}
