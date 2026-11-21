"use client";

import { useActionState, useId } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { SubmitButton } from "@/components/forms/submit-button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { type ActionState, initialActionState } from "@/lib/action-state";
import { SUPPORT_RULE_BOUNDS, SUPPORT_RULE_LABELS, type SupportRules } from "@/lib/assessment";
import { USAGE_LIMIT_KEYS, USAGE_LIMIT_LABELS, type UsageLimitKey } from "@/lib/usage";
import {
  requestUsageLimitChangeAction,
  updateClassUsageLimitsAction,
  updatePlatformUsagePolicyAction,
  updateSupportRulesAction,
} from "@/server/actions/control-center";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

/** useActionState with a toast on success; the form re-mounts after a save (fresh defaults). */
function useToastAction(action: Action) {
  return useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await action(prev, formData);
    if (result.success) toast.success(result.success);
    return result;
  }, initialActionState);
}

/** The class's own daily budgets: any value up to what the teacher may set; empty = platform default. */
export function UsageLimitsForm({
  classroomId,
  overrides,
  defaults,
  teacherMax,
}: {
  classroomId: string;
  overrides: Partial<Record<UsageLimitKey, number>>;
  defaults: Record<UsageLimitKey, number>;
  teacherMax: Record<UsageLimitKey, number>;
}) {
  const [state, formAction] = useToastAction(updateClassUsageLimitsAction.bind(null, classroomId));
  const uid = useId();
  const e = state.fieldErrors ?? {};
  return (
    <form action={formAction} className="grid gap-4" noValidate key={state.success ?? "limits"}>
      {state.error && <FormAlert state={state} />}
      <div className="grid gap-4 sm:grid-cols-2">
        {USAGE_LIMIT_KEYS.map((key) => (
          <Field
            key={key}
            id={`${uid}${key}`}
            name={key}
            label={USAGE_LIMIT_LABELS[key]}
            type="number"
            min={1}
            max={teacherMax[key]}
            placeholder={`Varsayılan: ${defaults[key]}`}
            defaultValue={state.values?.[key] ?? overrides[key] ?? ""}
            errors={e[key]}
            hint={`Kendiniz en fazla ${teacherMax[key]} yapabilirsiniz. Boş: platform varsayılanı.`}
          />
        ))}
      </div>
      <div>
        <SubmitButton size="sm">Sınırları kaydet</SubmitButton>
      </div>
    </form>
  );
}

/** Asking an admin for budgets above what the teacher may set (never above the platform ceiling). */
export function LimitRequestForm({ classroomId, ceilings }: { classroomId: string; ceilings: Record<UsageLimitKey, number> }) {
  const [state, formAction] = useToastAction(requestUsageLimitChangeAction.bind(null, classroomId));
  const uid = useId();
  const e = state.fieldErrors ?? {};
  return (
    <form action={formAction} className="grid gap-4" noValidate key={state.success ?? "request"}>
      {state.error && <FormAlert state={state} />}
      <div className="grid gap-4 sm:grid-cols-2">
        {USAGE_LIMIT_KEYS.map((key) => (
          <Field
            key={key}
            id={`${uid}req${key}`}
            name={key}
            label={USAGE_LIMIT_LABELS[key]}
            type="number"
            min={1}
            max={ceilings[key]}
            placeholder={`Platform üst sınırı: ${ceilings[key]}`}
            defaultValue={state.values?.[key] ?? ""}
            errors={e[key]}
          />
        ))}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${uid}reason`}>Gerekçe (yöneticiye)</Label>
        <Textarea
          id={`${uid}reason`}
          name="reason"
          rows={2}
          maxLength={300}
          defaultValue={state.values?.reason ?? ""}
          aria-invalid={e.reason ? true : undefined}
          placeholder="ör. Sınav haftasında sınıf robotla daha çok çalışacak."
        />
        {e.reason && <p className="text-xs text-destructive">{e.reason[0]}</p>}
      </div>
      <div>
        <SubmitButton size="sm" variant="outline">
          Yöneticiye gönder
        </SubmitButton>
      </div>
    </form>
  );
}

/** The class's support-suggestion rule, within fixed bounds. */
export function SupportRulesForm({ classroomId, rules }: { classroomId: string; rules: SupportRules }) {
  const [state, formAction] = useToastAction(updateSupportRulesAction.bind(null, classroomId));
  const uid = useId();
  const e = state.fieldErrors ?? {};
  const keys = Object.keys(SUPPORT_RULE_BOUNDS) as (keyof SupportRules)[];
  return (
    <form action={formAction} className="grid gap-4" noValidate key={state.success ?? "rules"}>
      {state.error && <FormAlert state={state} />}
      <div className="grid gap-4 sm:grid-cols-2">
        {keys.map((key) => (
          <Field
            key={key}
            id={`${uid}${key}`}
            name={key}
            label={SUPPORT_RULE_LABELS[key]}
            type="number"
            min={SUPPORT_RULE_BOUNDS[key].min}
            max={SUPPORT_RULE_BOUNDS[key].max}
            defaultValue={state.values?.[key] ?? String(rules[key])}
            errors={e[key]}
            hint={`${SUPPORT_RULE_BOUNDS[key].min}-${SUPPORT_RULE_BOUNDS[key].max}`}
          />
        ))}
      </div>
      <div>
        <SubmitButton size="sm">Kuralı kaydet</SubmitButton>
      </div>
    </form>
  );
}

/** Admin: platform default and ceiling for each budget (each ≤ the absolute maximum in code). */
export function PlatformPolicyForm({
  policy,
  hardMax,
}: {
  policy: { defaults: Record<UsageLimitKey, number>; ceilings: Record<UsageLimitKey, number> };
  hardMax: Record<UsageLimitKey, number>;
}) {
  const [state, formAction] = useToastAction(updatePlatformUsagePolicyAction);
  const uid = useId();
  const e = state.fieldErrors ?? {};
  return (
    <form action={formAction} className="grid gap-4" noValidate key={state.success ?? "policy"}>
      {state.error && <FormAlert state={state} />}
      {USAGE_LIMIT_KEYS.map((key) => (
        <fieldset key={key} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
          <legend className="px-1 text-sm font-medium">{USAGE_LIMIT_LABELS[key]}</legend>
          <Field
            id={`${uid}d${key}`}
            name={`default.${key}`}
            label="Varsayılan"
            type="number"
            min={1}
            defaultValue={state.values?.[`default.${key}`] ?? String(policy.defaults[key])}
            errors={e[`default.${key}`]}
          />
          <Field
            id={`${uid}c${key}`}
            name={`ceiling.${key}`}
            label={`Üst sınır (en fazla ${hardMax[key]})`}
            type="number"
            min={1}
            max={hardMax[key]}
            defaultValue={state.values?.[`ceiling.${key}`] ?? String(policy.ceilings[key])}
            errors={e[`ceiling.${key}`]}
          />
        </fieldset>
      ))}
      <div>
        <SubmitButton size="sm">Politikayı kaydet</SubmitButton>
      </div>
    </form>
  );
}
