import { ChevronRightIcon, DoorOpenIcon, LayoutGridIcon, PlusIcon, SchoolIcon, UsersIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ClassroomCardCover } from "@/components/classroom-visuals";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { StatTile } from "@/components/stat-tile";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { classroomStyle } from "@/lib/classroom-theme";
import { listMyTeachingClassrooms } from "@/server/queries/classrooms";
import { requireRole } from "@/server/session";

export const metadata: Metadata = { title: "Sınıflarım" };

export default function TeacherHomePage() {
  return (
    <div className="grid gap-8">
      <section className="surface-hero rounded-2xl p-5 shadow-soft sm:p-6">
        <PageHeader
          icon={LayoutGridIcon}
          eyebrow={
            <Suspense fallback="Hoş geldiniz">
              <Greeting />
            </Suspense>
          }
          title="Sınıflarım"
          description="Oluşturduğunuz sınıflar ve katılım kodları."
          actions={
            <Link href="/ogretmen/siniflar/yeni" className={buttonVariants({ size: "lg" })}>
              <PlusIcon aria-hidden />
              Yeni sınıf
            </Link>
          }
        />
      </section>
      <Suspense fallback={<PageSkeleton />}>
        <ClassroomList />
      </Suspense>
    </div>
  );
}

async function Greeting() {
  const user = await requireRole("teacher");
  return <>Merhaba, {user.name}</>;
}

async function ClassroomList() {
  const classrooms = await listMyTeachingClassrooms();

  if (classrooms.length === 0) {
    return (
      <EmptyState icon={SchoolIcon} title="Henüz sınıfınız yok">
        İlk sınıfınızı oluşturun ve katılım kodunu öğrencilerinizle paylaşın.
      </EmptyState>
    );
  }

  const active = classrooms.filter((c) => !c.archivedAt);
  const students = active.reduce((sum, c) => sum + c.studentCount, 0);
  const joinable = active.filter((c) => c.joinEnabled).length;

  return (
    <div className="grid gap-8">
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <StatTile icon={LayoutGridIcon} label="Aktif sınıf" value={active.length} />
        <StatTile icon={UsersIcon} label="Aktif sınıflardaki öğrenci" value={students} />
        <StatTile icon={DoorOpenIcon} label="Katılıma açık sınıf" value={joinable} />
      </div>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {classrooms.map((c) => (
          <li key={c.id}>
            <Link
              href={`/ogretmen/siniflar/${c.id}`}
              className="group block h-full rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <Card
                style={classroomStyle(c.id)}
                className="h-full gap-2 pt-0 transition-all duration-200 group-hover:-translate-y-0.5 group-hover:shadow-lift motion-reduce:transform-none"
              >
                <ClassroomCardCover name={c.name} muted={Boolean(c.archivedAt)} />
                <CardHeader>
                  <CardTitle className="text-[0.95rem]">{c.name}</CardTitle>
                  {c.description && <CardDescription className="line-clamp-2">{c.description}</CardDescription>}
                </CardHeader>
                <CardContent className="mt-auto flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <UsersIcon className="size-4" aria-hidden />
                    {c.studentCount} öğrenci
                  </span>
                  {c.archivedAt ? (
                    <Badge variant="secondary">Arşivlendi</Badge>
                  ) : (
                    <Badge variant="outline" className="font-mono">
                      {c.joinCode}
                    </Badge>
                  )}
                  {!c.archivedAt && !c.joinEnabled && <Badge variant="secondary">Katılıma kapalı</Badge>}
                  <ChevronRightIcon
                    className="ml-auto size-4 text-primary opacity-0 transition-opacity group-hover:opacity-100"
                    aria-hidden
                  />
                </CardContent>
              </Card>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
