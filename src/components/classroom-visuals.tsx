import type { ReactNode } from "react";
import { monogram, classroomStyle } from "@/lib/classroom-theme";
import { cn } from "@/lib/utils";

/** The classroom's monogram on a white tile, coloured with the classroom's ink. Decorative. */
export function ClassroomMonogram({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "class-ink grid size-11 shrink-0 place-items-center rounded-xl bg-card font-heading text-base font-semibold shadow-soft ring-1 ring-foreground/8",
        className,
      )}
    >
      {monogram(name)}
    </span>
  );
}

/**
 * Top of a classroom card: the colour band with the monogram overlapping its lower edge.
 * Put it first inside a `Card` with `pt-0` and give the card `style={classroomStyle(id)}`.
 */
export function ClassroomCardCover({ name, muted = false }: { name: string; muted?: boolean }) {
  return (
    <div aria-hidden className={cn("relative mb-3 h-16", muted && "opacity-45 grayscale")}>
      <div className="class-cover absolute inset-0" />
      <ClassroomMonogram name={name} className="absolute -bottom-5 left-4" />
    </div>
  );
}

/** Page banner for one classroom: its colour band, monogram and the page header below. */
export function ClassroomBanner({
  id,
  name,
  archived = false,
  children,
}: {
  id: string;
  name: string;
  archived?: boolean;
  children: ReactNode;
}) {
  return (
    <section style={classroomStyle(id)} className="overflow-hidden rounded-2xl bg-card shadow-soft ring-1 ring-foreground/8">
      <div aria-hidden className={cn("class-cover h-16 sm:h-20", archived && "opacity-45 grayscale")} />
      <div className="grid gap-3 px-4 pb-5 sm:px-6">
        <ClassroomMonogram name={name} className="-mt-6 size-12 text-lg" />
        {children}
      </div>
    </section>
  );
}
