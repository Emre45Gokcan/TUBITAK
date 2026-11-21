"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export function NavLink({
  href,
  exact = false,
  except = [],
  children,
}: {
  href: string;
  exact?: boolean;
  /** Sub-paths that belong to another menu item (e.g. /ogretmen/personalar under /ogretmen). */
  except?: string[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const inside = (base: string) => pathname === base || pathname.startsWith(`${base}/`);
  const active =
    pathname === href || (!exact && pathname.startsWith(`${href}/`) && !except.some(inside));
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "rounded-md px-2 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground",
        active && "bg-muted font-medium text-foreground",
      )}
    >
      {children}
    </Link>
  );
}
