import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** A number with its label, for a short summary row at the top of a page. */
export function StatTile({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-2 rounded-xl bg-card p-3 shadow-soft ring-1 ring-foreground/8 sm:flex-row sm:items-center sm:gap-3 sm:px-4">
      <span aria-hidden className="hidden size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary sm:grid">
        <Icon className="size-[1.125rem]" />
      </span>
      <div className="grid min-w-0 leading-tight">
        <span className="font-heading text-xl font-semibold tabular-nums">{value}</span>
        <span className="text-xs text-muted-foreground">{label}</span>
      </div>
    </div>
  );
}
