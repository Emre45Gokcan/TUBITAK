import { APP_NAME } from "@/lib/app-name";
import { cn } from "@/lib/utils";

/**
 * The Masi mark: two overlapping rings ("masi" is "friend" in Quechua) on a tile in the theme colours.
 * Decorative; the name next to it (or the surrounding link) carries the meaning.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-[0.7rem] bg-linear-to-br from-primary to-[color-mix(in_oklch,var(--primary),var(--theme-2)_55%)] text-primary-foreground shadow-soft",
        className,
      )}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="size-[62%]">
        <circle cx="9" cy="12" r="5.25" />
        <circle cx="15" cy="12" r="5.25" opacity="0.7" />
      </svg>
    </span>
  );
}

/** Mark and name together, for headers. */
export function BrandLogo({ className, markClassName }: { className?: string; markClassName?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-heading font-semibold tracking-tight", className)}>
      <BrandMark className={markClassName} />
      {APP_NAME}
    </span>
  );
}
