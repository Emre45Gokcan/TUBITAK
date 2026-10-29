import { ShieldCheckIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CompanionChat } from "@/components/companion/companion-chat";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getStudentCompanion } from "@/server/queries/companion";

export const metadata: Metadata = { title: "Web robotu" };

export default function StudentRobotPage({ params }: PageProps<"/ogrenci/siniflar/[id]/robot">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StudentRobot params={params} />
    </Suspense>
  );
}

async function StudentRobot({ params }: Pick<PageProps<"/ogrenci/siniflar/[id]/robot">, "params">) {
  const { id } = await params;
  const { classroom, featureEnabled, available, session } = await getStudentCompanion(id);

  return (
    <div className="grid gap-6">
      <Link href={`/ogrenci/siniflar/${classroom.id}`} className="text-sm text-muted-foreground hover:underline">
        ← {classroom.name}
      </Link>
      <PageHeader title="Web robotu" description={`${classroom.name} · Öğretmen: ${classroom.teacherName}`} />

      {!available ? (
        <Card>
          <CardHeader>
            <CardTitle>Web robotu bu sınıfta kapalı</CardTitle>
            <CardDescription>
              {!featureEnabled
                ? "Web robotu bu ortamda henüz kullanıma açılmadı."
                : classroom.archivedAt
                  ? "Bu sınıf arşivlendi."
                  : "Öğretmenin bu sınıf için web robotunu henüz açmadı."}
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <>
          <Alert>
            <ShieldCheckIcon />
            <AlertDescription>
              Mesajların ve robotun yanıtları bu sınıf için kaydedilir. Ses kaydın saklanmaz; yalnızca yazıya
              çevrilir. Adres, telefon veya şifre gibi kişisel bilgilerini paylaşma. Yapay zekâ hata yapabilir;
              önemli bilgileri öğretmeninle doğrula.
            </AlertDescription>
          </Alert>
          <CompanionChat
            mode="student"
            classroomId={classroom.id}
            initialSessionId={session?.id ?? null}
            initialMessages={session?.messages ?? []}
          />
        </>
      )}
    </div>
  );
}
