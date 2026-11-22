import { EyeIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CompanionChat } from "@/components/companion/companion-chat";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { helpSummary } from "@/lib/assignment";
import { webRobotEnabled } from "@/server/companion/config";
import { studentImagesEnabled } from "@/server/images/config";
import { getTeacherAssignment } from "@/server/queries/assignments";

export const metadata: Metadata = { title: "Ödev önizlemesi" };

export default function AssignmentPreviewPage({ params }: PageProps<"/ogretmen/siniflar/[id]/odevler/[odevId]/onizle">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AssignmentPreview params={params} />
    </Suspense>
  );
}

async function AssignmentPreview({ params }: Pick<PageProps<"/ogretmen/siniflar/[id]/odevler/[odevId]/onizle">, "params">) {
  const { id, odevId } = await params;
  const { assignment: a, classroom, persona, effective } = await getTeacherAssignment(id, odevId);

  return (
    <div className="grid gap-6">
      <Link href={`/ogretmen/siniflar/${classroom.id}/odevler/${a.id}`} className="text-sm text-muted-foreground hover:underline">
        ← {a.title}
      </Link>
      <PageHeader title="Ödev önizlemesi" description={`${a.title} · ${persona.character.name}`} />
      <Alert>
        <EyeIcon />
        <AlertTitle>Önizleme modu</AlertTitle>
        <AlertDescription>
          Robot, öğrencilerin bu ödevde göreceği persona sürümü ve yardım kurallarıyla yanıt verir ({helpSummary(effective)})
          Önizleme mesajları ve fotoğrafları kaydedilmez ve öğrenci verisine yazılmaz.
          {a.imagesEnabled ? " Bu ödevde fotoğraf gönderilebilir; deneme fotoğrafı ekleyebilirsiniz." : " Bu ödevde fotoğraf kapalı."}
        </AlertDescription>
      </Alert>
      {(await webRobotEnabled()) ? (
        <CompanionChat
          mode="preview"
          classroomId={classroom.id}
          assignmentId={a.id}
          look={persona.character.avatar}
          initialSessionId={null}
          initialMessages={[]}
          imagesAllowed={a.imagesEnabled && (await studentImagesEnabled())}
        />
      ) : (
        <p className="text-sm text-muted-foreground">Web robotu bu ortamda henüz kullanıma açılmadı.</p>
      )}
    </div>
  );
}
