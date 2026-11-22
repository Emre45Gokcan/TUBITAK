import { EyeIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PersonaPreview } from "@/components/companion/persona-preview";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { getCompanionPreview } from "@/server/queries/companion";
import { listPreviewOptions } from "@/server/queries/personas";

export const metadata: Metadata = { title: "Web robotu önizlemesi" };

export default function RobotPreviewPage({ params }: PageProps<"/ogretmen/siniflar/[id]/robot">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <RobotPreview params={params} />
    </Suspense>
  );
}

async function RobotPreview({ params }: Pick<PageProps<"/ogretmen/siniflar/[id]/robot">, "params">) {
  const { id } = await params;
  const { viewer, classroom, featureEnabled } = await getCompanionPreview(id);
  const options = await listPreviewOptions(viewer);

  return (
    <div className="grid gap-6">
      <Link href={`/ogretmen/siniflar/${classroom.id}`} className="text-sm text-muted-foreground hover:underline">
        ← {classroom.name}
      </Link>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            Web robotu önizlemesi
            <Badge variant={classroom.aiEnabled ? "outline" : "secondary"}>
              {classroom.aiEnabled ? "Öğrencilere açık" : "Öğrencilere kapalı"}
            </Badge>
          </span>
        }
        description={classroom.name}
      />
      <Alert>
        <EyeIcon />
        <AlertTitle>Önizleme modu</AlertTitle>
        <AlertDescription>
          Öğrencilerin göreceği robotu ya da bir personayı deneyin. Genel sohbette öğrenciler varsayılan çalışma
          robotuyla konuşur; bir ödevde ise robot, o ödeve bağladığınız personayla konuşur. Önizleme mesajları kaydedilmez ve öğrenci
          verisine yazılmaz; sayfayı yenileyince konuşma silinir. Sesli yanıt açıksa ses dosyası yalnızca 10 dakika
          dinlenebilir.
        </AlertDescription>
      </Alert>
      {featureEnabled ? (
        <PersonaPreview options={options} initialRef="default" classroomId={classroom.id} />
      ) : (
        <p className="text-sm text-muted-foreground">Web robotu bu ortamda henüz kullanıma açılmadı.</p>
      )}
    </div>
  );
}
