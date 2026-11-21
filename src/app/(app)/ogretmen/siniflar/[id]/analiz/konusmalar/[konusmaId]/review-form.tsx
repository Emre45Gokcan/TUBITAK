"use client";

import { useActionState, useId } from "react";
import { FormAlert } from "@/components/forms/form-alert";
import { SubmitButton } from "@/components/forms/submit-button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { initialActionState } from "@/lib/action-state";
import { REVIEW_LABELS, REVIEW_VERDICTS, type ReviewVerdict } from "@/lib/privacy";
import { reviewResponseAction } from "@/server/actions/privacy";

/** The teacher's own judgement of one robot reply. Students never see it. */
export function ReviewForm({
  messageId,
  current,
}: {
  messageId: string;
  current: { verdict: ReviewVerdict; note: string | null } | null;
}) {
  const [state, formAction] = useActionState(reviewResponseAction, initialActionState);
  const uid = useId();
  return (
    <form action={formAction} className="grid gap-2 rounded-lg bg-muted/40 p-2" aria-label="Yanıtı değerlendir">
      <input type="hidden" name="messageId" value={messageId} />
      <fieldset className="flex flex-wrap items-center gap-3 text-xs">
        <legend className="sr-only">Değerlendirme</legend>
        {REVIEW_VERDICTS.map((verdict) => (
          <label key={verdict} className="flex items-center gap-1">
            <input type="radio" name="verdict" value={verdict} defaultChecked={current?.verdict === verdict} className="accent-primary" />
            {REVIEW_LABELS[verdict]}
          </label>
        ))}
      </fieldset>
      <Label htmlFor={`${uid}note`} className="sr-only">
        Not (yalnızca siz görürsünüz)
      </Label>
      <Textarea
        id={`${uid}note`}
        name="note"
        rows={1}
        maxLength={500}
        defaultValue={current?.note ?? ""}
        placeholder="Not (isteğe bağlı, yalnızca siz görürsünüz)"
        className="min-h-8 text-xs"
      />
      <div className="flex items-center gap-2">
        <SubmitButton size="xs" variant="outline">
          Kaydet
        </SubmitButton>
        {state.success && <span className="text-xs text-muted-foreground">{state.success}</span>}
      </div>
      {state.error && <FormAlert state={state} />}
    </form>
  );
}
