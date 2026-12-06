import Link from "next/link";
import type { ReactNode } from "react";
import { BrandLogo } from "@/components/brand";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-4 py-12">
      <Link
        href="/"
        className="mx-auto rounded-lg text-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <BrandLogo markClassName="size-9" />
      </Link>
      {children}
    </main>
  );
}
