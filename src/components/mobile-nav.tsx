"use client";

import { Menu } from "@base-ui/react/menu";
import { LogOutIcon, MenuIcon, UserIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef } from "react";
import { type NavItem, isNavActive } from "@/components/nav-link";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { signOutAction } from "@/server/actions/auth";

const itemClass =
  "flex min-h-10 items-center gap-2 rounded-md px-2 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground data-highlighted:bg-accent data-highlighted:text-accent-foreground";

/**
 * The header menu on narrow screens: one button instead of a wrapped row of links.
 * Links are big enough to tap; the current section is marked as on wide screens.
 */
export function MobileNav({
  links,
  name,
  roleLabel,
  className,
}: {
  links: NavItem[];
  name: string;
  roleLabel: string;
  className?: string;
}) {
  const pathname = usePathname();
  const signOutForm = useRef<HTMLFormElement>(null);
  return (
    <div className={cn("ml-auto", className)}>
      <form ref={signOutForm} action={signOutAction} hidden />
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" size="lg" />}>
          <MenuIcon aria-hidden />
          Menü
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64 max-w-[calc(100vw-2rem)] p-1.5">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="grid gap-0.5 px-2 py-1.5">
              <span className="truncate text-sm font-medium text-foreground">{name}</span>
              <span className="text-xs font-normal">{roleLabel}</span>
            </DropdownMenuLabel>
          </DropdownMenuGroup>
          {links.length > 0 && (
            <>
              <DropdownMenuSeparator />
              <nav aria-label="Ana menü" className="grid gap-0.5">
                {links.map((link) => {
                  const active = isNavActive(pathname, link);
                  return (
                    <Menu.LinkItem
                      key={link.href}
                      closeOnClick
                      render={<Link href={link.href} />}
                      aria-current={active ? "page" : undefined}
                      className={cn(itemClass, active && "bg-primary/10 font-medium text-primary")}
                    >
                      {link.label}
                    </Menu.LinkItem>
                  );
                })}
              </nav>
            </>
          )}
          <DropdownMenuSeparator />
          <Menu.LinkItem
            closeOnClick
            render={<Link href="/hesap" />}
            aria-current={pathname === "/hesap" ? "page" : undefined}
            className={cn(itemClass, pathname === "/hesap" && "bg-primary/10 font-medium text-primary")}
          >
            <UserIcon className="size-4" aria-hidden />
            Hesabım
          </Menu.LinkItem>
          <DropdownMenuItem className={itemClass} onClick={() => signOutForm.current?.requestSubmit()}>
            <LogOutIcon aria-hidden />
            Çıkış yap
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
