import { BotIcon, MessageCircleIcon, SchoolIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ClassroomCardCover } from "@/components/classroom-visuals";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Badge } from "@/components/ui/badge";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { classroomStyle } from "@/lib/classroom-theme";
import { listMyCompanionClassrooms } from "@/server/queries/companion";

export const metadata: Metadata = { title: "Web robotu" };

export default function StudentRobotHomePage() {
  return (
    <div className="grid gap-6">
      <PageHeader
        icon={BotIcon}
        title="Web robotu"
        description="Sınıfının yapay zekâ çalışma robotuyla yazarak veya sesli konuş."
      />
      <Suspense fallback={<PageSkeleton />}>
        <ClassroomChooser />
      </Suspense>
    </div>
  );
}

async function ClassroomChooser() {
  const { featureEnabled, classrooms } = await listMyCompanionClassrooms();
  if (!featureEnabled) {
    return <EmptyState icon={BotIcon} title="Web robotu bu ortamda henüz kullanıma açılmadı." />;
  }
  if (classrooms.length === 0) {
    return <EmptyState icon={SchoolIcon} title="Önce öğretmeninin verdiği kodla bir sınıfa katıl." />;
  }

  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {classrooms.map((c) => {
        const open = c.aiEnabled && c.generalChatEnabled && !c.archivedAt;
        const card = (
          <Card
            style={classroomStyle(c.id)}
            className={
              open
                ? "h-full gap-2 pt-0 transition-all duration-200 group-hover:-translate-y-0.5 group-hover:shadow-lift motion-reduce:transform-none"
                : "h-full gap-2 pt-0 opacity-75"
            }
          >
            <ClassroomCardCover name={c.name} muted={!open} />
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2">
                {open && <MessageCircleIcon className="size-4" aria-hidden />}
                {c.name}
              </CardTitle>
              <CardDescription className="flex flex-wrap items-center gap-2">
                Öğretmen: {c.teacherName}
                {open ? (
                  <Badge variant="outline">Açık</Badge>
                ) : (
                  <Badge variant="secondary">
                    {c.archivedAt ? "Arşivlendi" : c.aiEnabled ? "Genel sohbet kapalı" : "Kapalı"}
                  </Badge>
                )}
              </CardDescription>
            </CardHeader>
          </Card>
        );
        return (
          <li key={c.id}>
            {open ? (
              <Link
                href={`/ogrenci/siniflar/${c.id}/robot`}
                className="group block h-full rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                {card}
              </Link>
            ) : (
              card
            )}
          </li>
        );
      })}
    </ul>
  );
}
