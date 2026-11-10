"use client";

import { UploadIcon } from "lucide-react";
import { useActionState, useId } from "react";
import { FormAlert } from "@/components/forms/form-alert";
import { SubmitButton } from "@/components/forms/submit-button";
import { Label } from "@/components/ui/label";
import { initialActionState } from "@/lib/action-state";
import { previewAssessmentImportAction } from "@/server/actions/assessments";

/** Upload step: the class is fixed by the page; the server checks the file and opens a preview. */
export function AssessmentImportForm({ classroomId }: { classroomId: string }) {
  const [state, formAction] = useActionState(previewAssessmentImportAction.bind(null, classroomId), initialActionState);
  const id = useId();
  return (
    <form action={formAction} className="grid gap-3">
      <FormAlert state={state} />
      <div className="grid gap-1.5">
        <Label htmlFor={id}>Sonuç dosyası (.xlsx ya da UTF-8 .csv, en fazla 512 KB)</Label>
        <input
          id={id}
          name="file"
          type="file"
          required
          accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          className="text-sm file:mr-3 file:rounded-md file:border file:bg-background file:px-3 file:py-1.5 file:text-sm"
        />
      </div>
      <div>
        <SubmitButton>
          <UploadIcon aria-hidden />
          Yükle ve önizle
        </SubmitButton>
      </div>
    </form>
  );
}
