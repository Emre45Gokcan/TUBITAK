import { BotIcon, ChevronRightIcon, ClipboardListIcon, InfoIcon, ListChecksIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/action-button";
import { ClassroomBanner } from "@/components/classroom-visuals";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate, formatDateTime } from "@/lib/format";
import { SUBJECT_LABELS, type Subject } from "@/lib/persona";
import { leaveClassroomAction } from "@/server/actions/enrollments";
import { webRobotEnabled } from "@/server/companion/config";
import { listStudentAssignments } from "@/server/queries/assignments";
import { getMyEnrolledClassroom } from "@/server/queries/classrooms";
import { miniAssessmentsEnabled } from "@/server/quizzes/config";

export const metadata: Metadata = { title: "Sınıf" };

export default function StudentClassroomPage({ params }: PageProps<"/ogrenci/siniflar/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Classroom params={params} />
    </Suspense>
  );
}

async function Classroom({ params }: Pick<PageProps<"/ogrenci/siniflar/[id]">, "params">) {
  const { id } = await params;
  const c = await getMyEnrolledClassroom(id);
  const assignments = await listStudentAssignments(c.id);

  return (
    <div className="grid gap-6">
      <Link href="/ogrenci" className="w-fit text-sm text-muted-foreground hover:text-foreground hover:underline">
        ← Sınıflarım
      </Link>
      <ClassroomBanner id={c.id} name={c.name} archived={Boolean(c.archivedAt)}>
        <PageHeader
          title={
            <span className="flex flex-wrap items-center gap-2">
              {c.name}
              {c.archivedAt && <Badge variant="secondary">Arşivlendi</Badge>}
            </span>
          }
          description={`Öğretmen: ${c.teacherName}`}
          actions={
            <>
              {(await webRobotEnabled()) && c.aiEnabled && c.generalChatEnabled && !c.archivedAt && (
                <Link href={`/ogrenci/siniflar/${c.id}/robot`} className={buttonVariants()}>
                  <BotIcon aria-hidden />
                  Robotla konuş
                </Link>
              )}
              <ActionButton
                action={leaveClassroomAction}
                fields={{ classroomId: c.id }}
                variant="destructive"
                confirm={{
                  title: "Sınıftan ayrılmak istiyor musunuz?",
                  description: "Tekrar katılmak için öğretmeninizden katılım kodunu almanız gerekir.",
                  confirmLabel: "Sınıftan ayrıl",
                }}
              >
                Sınıftan ayrıl
              </ActionButton>
            </>
          }
        />
      </ClassroomBanner>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <InfoIcon className="size-4" aria-hidden />
            Sınıf bilgileri
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm">
          {c.description && <p className="whitespace-pre-line">{c.description}</p>}
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-muted-foreground">
            <dt>Öğrenci sayısı</dt>
            <dd className="text-foreground">{c.studentCount}</dd>
            <dt>Katılma tarihi</dt>
            <dd className="text-foreground">{formatDate(c.enrolledAt)}</dd>
          </dl>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ClipboardListIcon className="size-4" aria-hidden />
            Ödevler
          </CardTitle>
        </CardHeader>
        <CardContent>
          {assignments.length === 0 ? (
            <p className="text-sm text-muted-foreground">Bu sınıfta şu an yayımlanmış bir ödev yok.</p>
          ) : (
            <ul className="grid gap-2">
              {assignments.map((a) => (
                <li key={a.id}>
                  <Link
                    href={`/ogrenci/siniflar/${c.id}/odevler/${a.id}`}
                    className="group flex items-center gap-3 rounded-lg border p-3 text-sm transition-colors hover:border-primary/30 hover:bg-primary/5 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    <span
                      aria-hidden
                      className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"
                    >
                      <ClipboardListIcon className="size-4" />
                    </span>
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="font-medium">{a.title}</span>
                      <span className="text-xs text-muted-foreground">
                        {SUBJECT_LABELS[a.subject as Subject] ?? a.subject}
                        {a.topic ? ` · ${a.topic}` : ""} · Yardımcı: {a.personaName}
                        {a.dueAt ? ` · Teslim: ${formatDateTime(a.dueAt)}` : ""}
                      </span>
                    </span>
                    <ChevronRightIcon
                      aria-hidden
                      className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary"
                    />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {(await miniAssessmentsEnabled()) && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ListChecksIcon className="size-4" aria-hidden />
              Mini değerlendirmeler
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm">
            <p className="text-muted-foreground">Öğretmeninin hazırladığı kısa değerlendirmeler. Not değildir; öğrenmeni görmene yardım eder.</p>
            <div>
              <Link href={`/ogrenci/siniflar/${c.id}/degerlendirmeler`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                Değerlendirmelere git
              </Link>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
