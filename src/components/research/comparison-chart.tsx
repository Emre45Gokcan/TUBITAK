// Small multiples comparing condition A and B on measured indicators of different units: one
// panel per metric, each with its own scale (never a shared or dual axis). Two series everywhere:
// A = slot 1 (blue), B = slot 2 (orange), validated on the light card surface (and the dark one).
// Values are labelled at the bar tip; hover/focus repeats them; the indicator table below is the
// table view.

export type ComparisonMetric = { id: string; label: string; a: number; b: number; aText: string; bText: string; note?: string };

const SERIES = [
  { key: "a", name: "A. Sabit persona" },
  { key: "b", name: "B. Uyarlanabilir ajan" },
] as const;

export function ComparisonChart({ metrics }: { metrics: ComparisonMetric[] }) {
  return (
    <div className="viz-root grid gap-4" data-testid="comparison-chart">
      <style>{`
        .viz-root { --series-a: #2a78d6; --series-b: #eb6834; }
        .dark .viz-root { --series-a: #3987e5; --series-b: #d95926; }
      `}</style>
      <ul className="flex flex-wrap gap-4 text-xs text-muted-foreground" aria-label="Açıklama">
        {SERIES.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span className="inline-block size-3 rounded-[3px]" style={{ background: `var(--series-${s.key})` }} aria-hidden />
            {s.name}
          </li>
        ))}
      </ul>
      <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
        {metrics.map((m) => {
          const max = Math.max(m.a, m.b) || 1;
          return (
            <figure key={m.id} className="grid gap-1.5" data-testid={`metric-${m.id}`}>
              <figcaption className="text-sm font-medium">
                {m.label}
                {m.note && <span className="block text-xs font-normal text-muted-foreground">{m.note}</span>}
              </figcaption>
              {/* A single baseline on the left; the two bars touch with a 2px surface gap. */}
              <div className="grid gap-[2px] border-l border-border">
                {SERIES.map((s) => {
                  const value = s.key === "a" ? m.a : m.b;
                  const text = s.key === "a" ? m.aText : m.bText;
                  const width = value > 0 ? Math.max(1, (value / max) * 100) : 0;
                  return (
                    <div key={s.key} className="group relative flex items-center gap-2 py-0.5" tabIndex={0} aria-label={`${s.name}: ${text}`}>
                      <div className="h-4 min-w-0 flex-1">
                        <div
                          className="h-4 rounded-r-[4px] transition-opacity group-hover:opacity-80 group-focus:opacity-80"
                          style={{ width: `${width * 0.82}%`, background: `var(--series-${s.key})` }}
                        />
                      </div>
                      <span className="absolute text-xs tabular-nums" style={{ left: `calc(${width * 0.82}% + 6px)` }}>
                        {text}
                      </span>
                      <span
                        role="tooltip"
                        className="pointer-events-none absolute -top-9 left-0 z-10 hidden whitespace-nowrap rounded-md border bg-popover px-2 py-1 text-xs shadow-sm group-hover:block group-focus:block"
                      >
                        <strong className="tabular-nums">{text}</strong>{" "}
                        <span className="inline-block h-0.5 w-3 align-middle" style={{ background: `var(--series-${s.key})` }} aria-hidden />{" "}
                        <span className="text-muted-foreground">{s.name}</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            </figure>
          );
        })}
      </div>
    </div>
  );
}
