import { RESULT_RANGES, type ResultRange } from "@/lib/assessment";
import { cn } from "@/lib/utils";

// Ordinal one-hue ramp (low → high result range), validated against the light and dark card
// surfaces: light #86b6ef→#0d366b, dark #1c5cab→#b7d3f6 (lightest step on dark = highest range).
const RANGE_FILL: Record<ResultRange, string> = {
  "%0-39": "bg-[#86b6ef] dark:bg-[#1c5cab]",
  "%40-59": "bg-[#3987e5] dark:bg-[#3987e5]",
  "%60-79": "bg-[#1c5cab] dark:bg-[#6da7ec]",
  "%80-100": "bg-[#0d366b] dark:bg-[#b7d3f6]",
};

/** Legend for the range bars (always shown with them: identity is never colour alone). */
export function RangeLegend() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Sonuç aralıkları">
      {RESULT_RANGES.map((r) => (
        <li key={r.label} className="flex items-center gap-1.5">
          <span aria-hidden className={cn("inline-block size-2.5 rounded-sm", RANGE_FILL[r.label])} />
          {r.label}
        </li>
      ))}
    </ul>
  );
}

/**
 * How one topic's results spread over the four ranges: one horizontal bar split into parts, with
 * a 2px gap between segments. Each segment shows its count on hover and focus; the counts are also
 * in the bar's label (and the table next to it gives the totals).
 */
export function RangeBar({ ranges, total }: { ranges: Record<ResultRange, number>; total: number }) {
  const parts = RESULT_RANGES.filter((r) => ranges[r.label] > 0);
  return (
    <div
      className="flex h-3 w-40 max-w-full gap-0.5"
      role="img"
      aria-label={`Dağılım: ${RESULT_RANGES.map((r) => `${r.label} ${ranges[r.label]}`).join(", ")}`}
    >
      {parts.map((r, i) => (
        <span
          key={r.label}
          className="group relative h-full"
          style={{ width: `${(ranges[r.label] / total) * 100}%` }}
        >
          <span
            tabIndex={0}
            aria-label={`${r.label}: ${ranges[r.label]} sonuç`}
            className={cn(
              "block h-full outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
              RANGE_FILL[r.label],
              i === 0 && "rounded-l",
              i === parts.length - 1 && "rounded-r",
            )}
          />
          <span
            role="tooltip"
            className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden w-max -translate-x-1/2 rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-sm group-focus-within:block group-hover:block"
          >
            {r.label}: <strong className="tabular-nums">{ranges[r.label]}</strong> sonuç
          </span>
        </span>
      ))}
    </div>
  );
}

/** One result as a percentage bar (single series), value in text colour beside it. */
export function PercentBar({ percent }: { percent: number }) {
  return (
    <span className="flex items-center gap-2">
      <span className="relative h-2 w-24 overflow-hidden rounded-full bg-muted" aria-hidden>
        <span
          className="absolute inset-y-0 left-0 rounded-full bg-[#2a78d6] dark:bg-[#3987e5]"
          style={{ width: `${Math.min(100, Math.max(percent > 0 ? 2 : 0, percent))}%` }}
        />
      </span>
      <span className="tabular-nums">%{percent.toLocaleString("tr-TR")}</span>
    </span>
  );
}
