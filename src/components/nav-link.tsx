"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export type NavItem = {
  href: string;
  label: string;
  /** Highlight only on the page itself, not on its sub-pages (e.g. /admin). */
  exact?: boolean;
  /** Sub-paths that belong to another menu item (e.g. /ogretmen/personalar under /ogretmen). */
  except?: string[];
};

/** Whether a menu item is the current section; shared by the inline menu and the phone menu. */
export function isNavActive(pathname: string, { href, exact = false, except = [] }: NavItem) {
  const inside = (base: string) => pathname === base || pathname.startsWith(`${base}/`);
  return pathname === href || (!exact && pathname.startsWith(`${href}/`) && !except.some(inside));
}

export function NavLink({
  href,
  exact = false,
  except = [],
  children,
}: {
  href: string;
  exact?: boolean;
  except?: string[];
  children: React.ReactNode;
}) {
  const active = isNavActive(usePathname(), { href, label: "", exact, except });
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "rounded-lg px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
        active && "bg-primary/10 font-medium text-primary hover:bg-primary/15 hover:text-primary",
      )}
    >
      {children}
    </Link>
  );
}
