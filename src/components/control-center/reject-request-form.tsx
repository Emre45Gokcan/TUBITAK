"use client";

import { useActionState, useId } from "react";
import { toast } from "sonner";
import { FormAlert } from "@/components/forms/form-alert";
import { SubmitButton } from "@/components/forms/submit-button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { type ActionState, initialActionState } from "@/lib/action-state";
import { resolveUsageLimitRequestAction } from "@/server/actions/control-center";

/** Admin: reject a limit request with a reason the teacher will see. */
export function RejectUsageRequestForm({ requestId }: { requestId: string }) {
  const [state, formAction] = useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await resolveUsageLimitRequestAction(prev, formData);
    if (result.success) toast.success(result.success);
    return result;
  }, initialActionState);
  const uid = useId();
  return (
    <form action={formAction} className="grid gap-2">
      {state.error && <FormAlert state={state} />}
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="decision" value="reject" />
      <Label htmlFor={`${uid}reason`} className="text-xs">
        Ret gerekçesi
      </Label>
      <Textarea id={`${uid}reason`} name="resolution" rows={2} maxLength={300} />
      <div>
        <SubmitButton size="sm" variant="outline">
          Reddet
        </SubmitButton>
      </div>
    </form>
  );
}
