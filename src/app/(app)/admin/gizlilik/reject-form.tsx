"use client";

import { useActionState, useId, useState } from "react";
import { toast } from "sonner";
import { SubmitButton } from "@/components/forms/submit-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type ActionState, initialActionState } from "@/lib/action-state";
import { rejectDeletionRequestAction } from "@/server/actions/privacy";

/** Reject with a reason the student will see (kept on the request, not in the audit log). */
export function RejectRequestForm({ requestId }: { requestId: string }) {
  const [open, setOpen] = useState(false);
  const uid = useId();
  const [, formAction] = useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await rejectDeletionRequestAction(prev, formData);
    if (result.error) toast.error(result.error);
    else if (result.success) toast.success(result.success);
    return result;
  }, initialActionState);

  if (!open) {
    return (
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        Reddet
      </Button>
    );
  }
  return (
    <form action={formAction} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="requestId" value={requestId} />
      <div className="grid gap-1 text-left">
        <Label htmlFor={`${uid}reason`} className="text-xs">
          Gerekçe (öğrenci görür)
        </Label>
        <Input id={`${uid}reason`} name="resolution" maxLength={300} required className="h-7 w-56 text-xs" />
      </div>
      <SubmitButton size="sm" variant="outline">
        Reddi gönder
      </SubmitButton>
    </form>
  );
}
