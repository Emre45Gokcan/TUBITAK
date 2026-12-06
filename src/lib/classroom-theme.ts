import type { CSSProperties } from "react";

/**
 * Hues for classroom colours (oklch). Spread around the wheel so neighbouring cards differ; each one is
 * used by the `class-cover` and `class-ink` utilities in globals.css.
 */
export const CLASSROOM_HUES = [262, 285, 310, 345, 25, 60, 145, 185, 220] as const;

/** A stable colour for a classroom, from its id (so renaming a class keeps its colour). */
export function classroomHue(id: string): number {
  // FNV-1a: cheap and spreads similar ids (uuids) well.
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return CLASSROOM_HUES[(hash >>> 0) % CLASSROOM_HUES.length];
}

/** Inline style that sets `--class-h` for the classroom colour utilities. */
export function classroomStyle(id: string): CSSProperties {
  return { "--class-h": classroomHue(id) } as CSSProperties;
}

/**
 * One or two characters for a monogram (a classroom, a user's avatar): the first letter or digit of the first two words,
 * upper-cased the Turkish way ("ilk" → "İ"). "9-A Matematik" → "9M", "Fizik" → "F".
 */
export function monogram(name: string): string {
  const firsts = name
    .split(/\s+/)
    .map((word) => word.match(/[\p{L}\p{N}]/u)?.[0])
    .filter((ch): ch is string => Boolean(ch));
  return firsts.slice(0, 2).join("").toLocaleUpperCase("tr-TR") || "?";
}
