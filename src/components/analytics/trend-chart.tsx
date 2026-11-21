import type { TrendPoint } from "@/lib/analytics";
import { cn } from "@/lib/utils";

const DAY_LABEL = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "short", timeZone: "Europe/Istanbul" });

function label(bucket: string) {
  return DAY_LABEL.format(new Date(`${bucket}T12:00:00+03:00`));
}

/**
 * Student messages per day (or week) as columns: one series, so no legend; the title names it.
 * Each column is focusable and shows its numbers on hover and focus; the same numbers are in the
 * table below the chart. Series colour validated against the light and dark card surfaces.
 */
export function TrendChart({ points, bucket }: { points: TrendPoint[]; bucket: "day" | "week" }) {
  const max = Math.max(1, ...points.map((p) => p.studentMessages));
  const unit = bucket === "day" ? "Gün" : "Hafta (Pazartesi)";
  const ticks = [0, Math.floor((points.length - 1) / 2), points.length - 1].filter((v, i, a) => a.indexOf(v) === i);

  return (
    <figure className="grid gap-3">
      <figcaption className="text-sm font-medium">
        {bucket === "day" ? "Günlük" : "Haftalık"} öğrenci mesajı
        <span className="ml-2 text-xs font-normal text-muted-foreground">En yüksek: {max}</span>
      </figcaption>
      <div className="relative">
        <div
          className="flex h-40 items-end gap-0.5 border-b border-border"
          role="img"
          aria-label={`${bucket === "day" ? "Günlük" : "Haftalık"} öğrenci mesajı grafiği; sayılar aşağıdaki tabloda.`}
        >
          {points.map((p, i) => (
            <div key={p.bucket} className="group relative flex h-full min-w-0 flex-1 items-end justify-center">
              {/* Hit target is the whole column slot, not just the painted bar. */}
              <span
                tabIndex={0}
                aria-label={`${label(p.bucket)}: ${p.studentMessages} öğrenci mesajı, ${p.conversations} konuşma`}
                className="absolute inset-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
              />
              <span
                aria-hidden
                className="w-full max-w-6 rounded-t bg-[#2a78d6] transition-opacity group-hover:opacity-80 dark:bg-[#3987e5]"
                style={{ height: p.studentMessages ? `${Math.max(2, (p.studentMessages / max) * 100)}%` : 0 }}
              />
              <span
                role="tooltip"
                className={cn(
                  "pointer-events-none absolute bottom-full z-10 mb-1 hidden w-max rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-sm group-focus-within:block group-hover:block",
                  // Anchor inward near the edges so the tooltip never leaves the card.
                  i < points.length / 3 ? "left-0" : i > (points.length * 2) / 3 ? "right-0" : "left-1/2 -translate-x-1/2",
                )}
              >
                <strong className="font-semibold tabular-nums">{p.studentMessages}</strong> öğrenci mesajı ·{" "}
                <strong className="font-semibold tabular-nums">{p.conversations}</strong> konuşma
                <span className="block text-muted-foreground">{label(p.bucket)}</span>
              </span>
            </div>
          ))}
        </div>
        <div className="relative mt-1 h-4 text-xs text-muted-foreground" aria-hidden>
          {ticks.map((i) => (
            <span
              key={i}
              className="absolute -translate-x-1/2 whitespace-nowrap first:translate-x-0 last:-translate-x-full"
              style={{ left: `${((i + 0.5) / points.length) * 100}%` }}
            >
              {label(points[i].bucket)}
            </span>
          ))}
        </div>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-xs text-muted-foreground">Tablo olarak göster</summary>
        <table className="mt-2 w-full text-xs tabular-nums">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-1 font-normal">{unit}</th>
              <th className="py-1 text-right font-normal">Öğrenci mesajı</th>
              <th className="py-1 text-right font-normal">Konuşma</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.bucket} className="border-t">
                <td className="py-1">{label(p.bucket)}</td>
                <td className="py-1 text-right">{p.studentMessages}</td>
                <td className="py-1 text-right">{p.conversations}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
