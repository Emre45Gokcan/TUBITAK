import Link from "next/link";
import { type ReactNode, Suspense } from "react";
import { BrandLogo } from "@/components/brand";
import { UserNav } from "@/components/user-nav";

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="sticky top-0 z-40 border-b border-border/70 bg-background/80 backdrop-blur-md">
        <div className="mx-auto flex min-h-16 w-full max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2">
          <Link href="/panel" className="rounded-lg focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
            <BrandLogo />
          </Link>
          {/* The session is read inside this boundary so the rest of the shell renders immediately. */}
          <Suspense fallback={<div className="h-8 flex-1" />}>
            <UserNav />
          </Suspense>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">{children}</main>
    </>
  );
}
