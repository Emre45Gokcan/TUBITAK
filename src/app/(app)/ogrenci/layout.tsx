import type { ReactNode } from "react";

/** Turns on the student colour theme (globals.css). Part of the static shell, so the colours are right from the first paint. */
export default function StudentLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <span hidden data-theme="student" />
      {children}
    </>
  );
}
