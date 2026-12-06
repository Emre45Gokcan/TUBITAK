import { LogOutIcon } from "lucide-react";
import Link from "next/link";
import { MobileNav } from "@/components/mobile-nav";
import { NavLink, type NavItem } from "@/components/nav-link";
import { buttonVariants } from "@/components/ui/button";
import { monogram } from "@/lib/classroom-theme";
import { ROLE_LABELS } from "@/lib/format";
import { cn } from "@/lib/utils";
import { signOutAction } from "@/server/actions/auth";
import { webRobotEnabled } from "@/server/companion/config";
import { type CurrentUser, getCurrentUser } from "@/server/session";

async function linksFor(user: CurrentUser): Promise<NavItem[]> {
  if (user.status !== "active") return [];
  switch (user.role) {
    case "admin":
      return [
        { href: "/admin", label: "Genel bakış", exact: true },
        { href: "/admin/kullanicilar", label: "Kullanıcılar" },
        { href: "/admin/siniflar", label: "Sınıflar" },
        { href: "/admin/ozellikler", label: "Özellikler" },
        { href: "/admin/robotlar", label: "Robotlar" },
        { href: "/admin/gizlilik", label: "Gizlilik" },
        { href: "/admin/kullanim", label: "Kullanım" },
        { href: "/admin/ajan", label: "Ajan" },
        { href: "/admin/guvenlik", label: "Güvenlik" },
        { href: "/admin/arastirma", label: "Araştırma" },
      ];
    case "teacher":
      return [
        { href: "/ogretmen", label: "Sınıflarım", except: ["/ogretmen/personalar"] },
        { href: "/ogretmen/personalar", label: "Personalar" },
      ];
    case "researcher":
      // Synthetic evaluations only (and only with an admin's explicit grant).
      return [{ href: "/arastirma", label: "Değerlendirme" }];
    case "student":
      return [
        { href: "/ogrenci", label: "Sınıflarım", except: ["/ogrenci/robot", "/ogrenci/verilerim"] },
        ...((await webRobotEnabled()) ? [{ href: "/ogrenci/robot", label: "Web robotu" }] : []),
        { href: "/ogrenci/verilerim", label: "Verilerim" },
      ];
  }
}

/** Header navigation; reads the session, so it renders inside a Suspense boundary. */
export async function UserNav() {
  const user = await getCurrentUser();
  if (!user) {
    return (
      <Link href="/giris" className={buttonVariants({ variant: "outline", size: "sm" })}>
        Giriş yap
      </Link>
    );
  }

  const links = await linksFor(user);
  // A long menu (the admin's) folds into the menu button on tablets too; short ones only on phones.
  const long = links.length > 5;
  return (
    <>
      {/* Students and teachers get their colour theme on every page, /hesap included (globals.css). */}
      {(user.role === "student" || user.role === "teacher") && <span hidden data-theme={user.role} />}
      <div className={cn("flex-1 flex-wrap items-center justify-between gap-2", long ? "hidden lg:flex" : "hidden md:flex")}>
        <nav className="flex flex-wrap items-center gap-1" aria-label="Ana menü">
          {links.map((link) => (
            <NavLink key={link.href} href={link.href} exact={link.exact} except={link.except}>
              {link.label}
            </NavLink>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <Link
            href="/hesap"
            className="group flex items-center gap-2.5 rounded-lg py-1 pr-1 pl-2 text-sm leading-tight transition-colors hover:bg-muted"
          >
            <span className="grid text-right">
              <span className="font-medium group-hover:underline">{user.name}</span>
              <span className="text-xs text-muted-foreground">{ROLE_LABELS[user.role]}</span>
            </span>
            <span
              aria-hidden
              className="grid size-8 place-items-center rounded-full bg-primary/12 text-xs font-semibold text-primary ring-1 ring-primary/20"
            >
              {monogram(user.name)}
            </span>
          </Link>
          <form action={signOutAction}>
            <button type="submit" className={buttonVariants({ variant: "ghost", size: "icon-sm" })}>
              <LogOutIcon aria-hidden />
              <span className="sr-only">Çıkış yap</span>
            </button>
          </form>
        </div>
      </div>
      <MobileNav
        links={links}
        name={user.name}
        roleLabel={ROLE_LABELS[user.role]}
        className={long ? "lg:hidden" : "md:hidden"}
      />
    </>
  );
}
