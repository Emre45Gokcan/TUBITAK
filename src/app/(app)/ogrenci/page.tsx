import { BookOpenIcon, CalendarIcon, ChevronRightIcon, KeyRoundIcon, SchoolIcon, UserRoundIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ClassroomCardCover } from "@/components/classroom-visuals";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { classroomStyle } from "@/lib/classroom-theme";
import { formatDate } from "@/lib/format";
import { listMyEnrolledClassrooms } from "@/server/queries/classrooms";
import { requireRole } from "@/server/session";
import { JoinForm } from "./join-form";

export const metadata: Metadata = { title: "Sınıflarım" };

export default function StudentHomePage() {
  return (
    <div className="grid gap-8">
      <section className="surface-hero grid gap-6 rounded-2xl p-5 shadow-soft sm:p-6 lg:grid-cols-[1fr_auto] lg:items-center">
        <PageHeader
          icon={BookOpenIcon}
          eyebrow={
            <Suspense fallback="Hoş geldiniz">
              <Greeting />
            </Suspense>
          }
          title="Sınıflarım"
          description="Katıldığınız sınıflar, ödevleriniz ve çalışma robotunuz burada."
        />
        <div className="grid gap-2 rounded-xl bg-card/80 p-4 ring-1 ring-foreground/8 lg:w-[22rem]">
          <p className="flex items-center gap-2 text-sm font-medium">
            <KeyRoundIcon className="size-4 text-primary" aria-hidden />
            Sınıfa katıl
          </p>
          <JoinForm />
        </div>
      </section>
      <Suspense fallback={<PageSkeleton />}>
        <StudentHome />
      </Suspense>
    </div>
  );
}

async function Greeting() {
  const user = await requireRole("student");
  const firstName = user.name.trim().split(/\s+/)[0];
  return <>Merhaba, {firstName}</>;
}

async function StudentHome() {
  const classrooms = await listMyEnrolledClassrooms();
  if (classrooms.length === 0) {
    return (
      <EmptyState icon={SchoolIcon} title="Henüz bir sınıfa katılmadınız.">
        Öğretmeninizin paylaştığı 7 haneli kodu yukarıdaki kutuya girin; sınıfınız burada görünür.
      </EmptyState>
    );
  }

  return (
    <section className="grid gap-3" aria-labelledby="my-classes">
      <h2 id="my-classes" className="text-sm font-semibold text-muted-foreground">
        {classrooms.length} sınıf
      </h2>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {classrooms.map((c) => (
          <li key={c.id}>
            <Link
              href={`/ogrenci/siniflar/${c.id}`}
              className="group block h-full rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <Card
                style={classroomStyle(c.id)}
                className="h-full gap-2 pt-0 transition-all duration-200 group-hover:-translate-y-0.5 group-hover:shadow-lift motion-reduce:transform-none"
              >
                <ClassroomCardCover name={c.name} muted={Boolean(c.archivedAt)} />
                <CardHeader>
                  <CardTitle className="flex flex-wrap items-center gap-2 text-[0.95rem]">
                    {c.name}
                    {c.archivedAt && <Badge variant="secondary">Arşivlendi</Badge>}
                  </CardTitle>
                  <CardDescription className="flex items-center gap-1.5">
                    <UserRoundIcon className="size-3.5" aria-hidden />
                    Öğretmen: {c.teacherName}
                  </CardDescription>
                </CardHeader>
                <CardContent className="mt-auto flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarIcon className="size-3.5" aria-hidden />
                    Katılma: {formatDate(c.enrolledAt)}
                  </span>
                  <ChevronRightIcon
                    className="size-4 text-primary opacity-0 transition-opacity group-hover:opacity-100"
                    aria-hidden
                  />
                </CardContent>
              </Card>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
