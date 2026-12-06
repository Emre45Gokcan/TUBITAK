"use client";

import { useActionState, useId } from "react";
import { toast } from "sonner";
import { FormAlert } from "@/components/forms/form-alert";
import { NativeSelect } from "@/components/forms/native-select";
import { SubmitButton } from "@/components/forms/submit-button";
import { Label } from "@/components/ui/label";
import { type ActionState, initialActionState } from "@/lib/action-state";
import { grantResearchAccessAction, runEvaluationAction } from "@/server/actions/research";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

function useToastAction(action: Action) {
  return useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await action(prev, formData);
    if (result.success) toast.success(result.success);
    return result;
  }, initialActionState);
}

const inputClass = "h-8 rounded-lg border border-input bg-transparent px-2.5 text-base md:text-sm";

/** Researcher: run a preset synthetic evaluation (optionally another seed, fewer repetitions). */
export function RunEvaluationForm({ experiments }: { experiments: { id: string; title: string; description: string; seed: number; repetitions: number }[] }) {
  const [state, formAction] = useToastAction(runEvaluationAction);
  const id = useId();
  return (
    <form action={formAction} className="grid gap-4" data-testid="run-evaluation-form">
      <FormAlert state={state} />
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-experiment`}>Deney</Label>
        <NativeSelect id={`${id}-experiment`} name="experimentId" defaultValue={experiments[0]?.id}>
          {experiments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.title} ({e.id}; tohum {e.seed}, {e.repetitions} tekrar)
            </option>
          ))}
        </NativeSelect>
        <ul className="grid gap-0.5 text-xs text-muted-foreground">
          {experiments.map((e) => (
            <li key={e.id}>
              <strong>{e.id}:</strong> {e.description}
            </li>
          ))}
        </ul>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-seed`}>Tohum (boş: deneyin kendi tohumu)</Label>
          <input id={`${id}-seed`} name="seed" type="number" min={0} max={2147483647} className={inputClass} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-repetitions`}>Tekrar (1-5; boş: deneyin değeri, en fazla 5)</Label>
          <input id={`${id}-repetitions`} name="repetitions" type="number" min={1} max={5} className={inputClass} />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Yalnızca sentetik senaryolar ve sahte yapay zekâ kullanılır: hiçbir öğrenci verisi okunmaz, ücretli bir yapay zekâ çağrısı
        yapılmaz. Aynı deney ve tohum her zaman aynı raporu verir.
      </p>
      <div>
        <SubmitButton>Değerlendirmeyi çalıştır</SubmitButton>
      </div>
    </form>
  );
}

/** Admin: grant dashboard access to an admin or researcher account, with a recorded basis. */
export function GrantResearchAccessForm({ eligible }: { eligible: { id: string; name: string; role: string }[] }) {
  const [state, formAction] = useToastAction(grantResearchAccessAction);
  const id = useId();
  if (!eligible.length) {
    return <p className="text-sm text-muted-foreground">Erişim verilebilecek başka etkin yönetici ya da araştırmacı hesabı yok.</p>;
  }
  return (
    <form action={formAction} className="grid gap-4" data-testid="grant-research-form">
      <FormAlert state={state} />
      <div className="grid gap-1.5 sm:max-w-sm">
        <Label htmlFor={`${id}-user`}>Hesap</Label>
        <NativeSelect id={`${id}-user`} name="userId" defaultValue={eligible[0].id}>
          {eligible.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name} ({u.role === "admin" ? "yönetici" : "araştırmacı"})
            </option>
          ))}
        </NativeSelect>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-basis`}>Gerekçe (proje, görev ve onay bilgisi; 20-300 karakter)</Label>
        <textarea id={`${id}-basis`} name="basis" maxLength={300} rows={2} className="rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-sm" />
      </div>
      <div>
        <SubmitButton>Erişim ver</SubmitButton>
      </div>
    </form>
  );
}
