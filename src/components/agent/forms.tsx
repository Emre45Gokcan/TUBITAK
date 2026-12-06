"use client";

import { useActionState, useId, useState } from "react";
import { toast } from "sonner";
import { FormAlert } from "@/components/forms/form-alert";
import { NativeSelect } from "@/components/forms/native-select";
import { SubmitButton } from "@/components/forms/submit-button";
import { Label } from "@/components/ui/label";
import { type ActionState, initialActionState } from "@/lib/action-state";
import {
  AGENT_LIMITS,
  AGENT_POLICY_BOUNDS,
  AGENT_STRATEGY_LABELS,
  AGENT_TOOL_DESCRIPTIONS,
  AGENT_TOOL_LABELS,
  type AgentConfig,
  type AgentPolicy,
  type AgentStrategy,
  type ConfigurableTool,
  DEFAULT_AGENT_CONFIG,
  REVIEW_VERDICT_LABELS,
  type ReviewVerdict,
} from "@/lib/agent";
import {
  draftAgentRecommendationsAction,
  resolveAgentRecommendationAction,
  reviewAgentDecisionAction,
  saveAssignmentAgentAction,
  updateAgentPolicyAction,
} from "@/server/actions/agent";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

function useToastAction(action: Action) {
  return useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await action(prev, formData);
    if (result.success) toast.success(result.success);
    return result;
  }, initialActionState);
}

/** Admin: the platform switch and daily run budgets. */
export function AgentPolicyForm({ policy }: { policy: AgentPolicy }) {
  const [state, formAction] = useToastAction(updateAgentPolicyAction);
  const id = useId();
  return (
    <form action={formAction} className="grid gap-4" data-testid="agent-policy-form">
      <FormAlert state={state} />
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" name="enabled" defaultChecked={policy.enabled} />
        Öğretmen denetimli ajanı platformda kullanıma aç
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        {(["studentRunsPerDay", "classRunsPerDay"] as const).map((key) => (
          <div key={key} className="grid gap-1.5">
            <Label htmlFor={`${id}-${key}`}>{key === "studentRunsPerDay" ? "Kullanıcı başına günlük ajan kararı" : "Sınıf başına günlük ajan kararı"}</Label>
            <input
              id={`${id}-${key}`}
              name={key}
              type="number"
              min={AGENT_POLICY_BOUNDS[key].min}
              max={AGENT_POLICY_BOUNDS[key].max}
              defaultValue={policy[key]}
              className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-base md:text-sm"
            />
          </div>
        ))}
      </div>
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-1 text-sm font-medium">Tek bir ajan kararı için sınırlar (aşılırsa sabit persona yanıt verir)</legend>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-maxRunTokens`}>Karar başına en fazla planlama tokenı</Label>
          <input
            id={`${id}-maxRunTokens`}
            name="maxRunTokens"
            type="number"
            min={AGENT_POLICY_BOUNDS.maxRunTokens.min}
            max={AGENT_POLICY_BOUNDS.maxRunTokens.max}
            defaultValue={policy.maxRunTokens}
            className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-base md:text-sm"
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-maxRunCostUsd`}>Karar başına en fazla tahmini maliyet (USD)</Label>
          <input
            id={`${id}-maxRunCostUsd`}
            name="maxRunCostUsd"
            type="number"
            step="0.001"
            min={AGENT_POLICY_BOUNDS.maxRunCostUsd.min}
            max={AGENT_POLICY_BOUNDS.maxRunCostUsd.max}
            defaultValue={policy.maxRunCostUsd}
            className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-base md:text-sm"
          />
        </div>
      </fieldset>
      <div>
        <SubmitButton>Kaydet</SubmitButton>
      </div>
    </form>
  );
}

/** Teacher: the explicit per-assignment configuration (tools, strategies, steps, on/off). */
export function AssignmentAgentForm({
  assignmentId,
  revision,
  enabled,
  config,
  toolOptions,
  strategyOptions,
}: {
  assignmentId: string;
  revision: number;
  enabled: boolean;
  config: AgentConfig | null;
  toolOptions: { id: ConfigurableTool; ok: boolean; note: string }[];
  strategyOptions: { id: AgentStrategy; allowed: boolean }[];
}) {
  const [state, formAction] = useToastAction(saveAssignmentAgentAction.bind(null, assignmentId, revision));
  const current = config ?? DEFAULT_AGENT_CONFIG;
  const id = useId();
  return (
    <form action={formAction} className="grid gap-4" data-testid="assignment-agent-form">
      <FormAlert state={state} />
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Ajanın okuyabileceği araçlar (hepsi salt okunur)</legend>
        {toolOptions.map((tool) => (
          <label key={tool.id} className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="tool" value={tool.id} defaultChecked={current.tools.includes(tool.id)} className="mt-1" />
            <span>
              {AGENT_TOOL_LABELS[tool.id]}
              <span className="block text-xs text-muted-foreground">
                {AGENT_TOOL_DESCRIPTIONS[tool.id]} Durum: {tool.note}.
              </span>
            </span>
          </label>
        ))}
        <p className="text-xs text-muted-foreground">“{AGENT_TOOL_LABELS.strategy_select}” her zaman kullanılır: {AGENT_TOOL_DESCRIPTIONS.strategy_select}</p>
      </fieldset>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">İzin verilen öğretim stratejileri (en az bir)</legend>
        {strategyOptions.map((strategy) => (
          <label key={strategy.id} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="strategy" value={strategy.id} defaultChecked={current.strategies.includes(strategy.id)} disabled={!strategy.allowed} />
            {AGENT_STRATEGY_LABELS[strategy.id]}
            {!strategy.allowed && <span className="text-xs text-muted-foreground">(ödevin cevap politikası izin vermiyor)</span>}
          </label>
        ))}
      </fieldset>
      <div className="grid gap-1.5 sm:max-w-xs">
        <Label htmlFor={`${id}-steps`}>Mesaj başına en fazla araç adımı</Label>
        <NativeSelect id={`${id}-steps`} name="maxSteps" defaultValue={String(current.maxSteps)}>
          {Array.from({ length: AGENT_LIMITS.maxSteps }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </NativeSelect>
      </div>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" name="enabled" defaultChecked={enabled} />
        Bu ödevde ajanı aç
      </label>
      <div>
        <SubmitButton>Ajan ayarlarını kaydet</SubmitButton>
      </div>
    </form>
  );
}

/**
 * Teacher: review one decision. Approve, reject (stops the agent in that session) or correct (sets
 * that session's next support). Affects only that session; settings and global rules stay as they are.
 */
export function DecisionReviewForm({
  decisionId,
  current,
  strategies,
}: {
  decisionId: string;
  current: { verdict: ReviewVerdict; correctedStrategy: string | null; note: string | null } | null;
  strategies: AgentStrategy[];
}) {
  const [state, formAction] = useToastAction(reviewAgentDecisionAction);
  const [verdict, setVerdict] = useState<ReviewVerdict>(current?.verdict ?? "approved");
  const id = useId();
  return (
    <form action={formAction} className="grid gap-2 rounded-md border p-2" data-testid="decision-review-form">
      <FormAlert state={state} />
      <input type="hidden" name="decisionId" value={decisionId} />
      <fieldset className="flex flex-wrap gap-3 text-xs">
        <legend className="sr-only">Değerlendirme</legend>
        {(["approved", "rejected", "corrected"] as const).map((v) => (
          <label key={v} className="flex items-center gap-1">
            <input type="radio" name="verdict" value={v} checked={verdict === v} onChange={() => setVerdict(v)} />
            {v === "approved" ? "Onayla" : v === "rejected" ? "Reddet (bu oturumda ajanı durdur)" : "Düzelt"}
          </label>
        ))}
      </fieldset>
      {verdict === "corrected" && (
        <div className="grid gap-1 sm:max-w-xs">
          <Label htmlFor={`${id}-strategy`} className="text-xs">
            Bu oturumda sıradaki destek
          </Label>
          <NativeSelect id={`${id}-strategy`} name="strategy" defaultValue={current?.correctedStrategy ?? strategies[0]}>
            {strategies.map((s) => (
              <option key={s} value={s}>
                {AGENT_STRATEGY_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        </div>
      )}
      <div className="grid gap-1">
        <Label htmlFor={`${id}-note`} className="text-xs">
          Not (isteğe bağlı, yalnızca sizin için; denetim kaydına yazılmaz)
        </Label>
        <textarea
          id={`${id}-note`}
          name="note"
          maxLength={500}
          rows={2}
          defaultValue={current?.note ?? ""}
          className="rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-sm"
        />
      </div>
      <div className="flex items-center gap-2">
        <SubmitButton size="sm">Değerlendirmeyi kaydet</SubmitButton>
        {current && <span className="text-xs text-muted-foreground">Şu an: {REVIEW_VERDICT_LABELS[current.verdict]}</span>}
      </div>
    </form>
  );
}

/** Teacher: ask for draft recommendations (counts only; nothing changes automatically). */
export function DraftRecommendationsForm({ assignmentId }: { assignmentId: string }) {
  const [state, formAction] = useToastAction(draftAgentRecommendationsAction);
  return (
    <form action={formAction} className="grid gap-2">
      <FormAlert state={state} />
      <input type="hidden" name="assignmentId" value={assignmentId} />
      <div>
        <SubmitButton size="sm" variant="outline">
          Taslak öneri hazırla
        </SubmitButton>
      </div>
    </form>
  );
}

/** Teacher: mark a draft recommendation as read, or dismiss it. */
export function ResolveRecommendationForm({ recommendationId }: { recommendationId: string }) {
  const [state, formAction] = useToastAction(resolveAgentRecommendationAction);
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      <FormAlert state={state} />
      <input type="hidden" name="recommendationId" value={recommendationId} />
      <SubmitButton size="sm" variant="outline" name="status" value="acknowledged">
        Okudum
      </SubmitButton>
      <SubmitButton size="sm" variant="ghost" name="status" value="dismissed">
        Kapat
      </SubmitButton>
    </form>
  );
}
