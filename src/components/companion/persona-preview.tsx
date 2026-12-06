"use client";

import { useId, useState } from "react";
import { NativeSelect } from "@/components/forms/native-select";
import { Label } from "@/components/ui/label";
import type { PreviewOption } from "@/server/queries/personas";
import { CompanionChat } from "./companion-chat";

const GROUP_LABELS: Record<PreviewOption["group"], string> = {
  default: "Varsayılan",
  template: "Hazır personalar",
  mine: "Personalarım",
};

/**
 * Teacher preview with a persona picker. Switching persona starts a new preview conversation
 * (the history of one persona would mislead another). Nothing is stored for students.
 */
export function PersonaPreview({
  options,
  initialRef,
  classroomId,
  imagesAllowed = false,
}: {
  options: PreviewOption[];
  initialRef: string;
  classroomId?: string;
  /** Persona sandbox only: test photos (class previews mirror general chat, which has none). */
  imagesAllowed?: boolean;
}) {
  const selectId = useId();
  const [ref, setRef] = useState(options.some((o) => o.ref === initialRef) ? initialRef : "default");
  const selected = options.find((o) => o.ref === ref) ?? options[0];
  const groups = (["default", "template", "mine"] as const)
    .map((group) => ({ group, items: options.filter((o) => o.group === group) }))
    .filter((g) => g.items.length > 0);

  return (
    <div className="grid gap-4">
      <div className="grid max-w-md gap-1.5">
        <Label htmlFor={selectId}>Önizlenen persona</Label>
        <NativeSelect id={selectId} value={ref} onChange={(event) => setRef(event.target.value)} className="w-full min-w-0">
          {groups.map(({ group, items }) => (
            <optgroup key={group} label={GROUP_LABELS[group]}>
              {items.map((o) => (
                <option key={o.ref} value={o.ref}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          ))}
        </NativeSelect>
        <p className="text-xs text-muted-foreground">Persona değişince önizleme konuşması yeniden başlar.</p>
      </div>
      <CompanionChat
        key={ref}
        mode="preview"
        classroomId={classroomId}
        personaRef={ref}
        look={selected.avatar}
        initialSessionId={null}
        initialMessages={[]}
        imagesAllowed={imagesAllowed}
      />
    </div>
  );
}
