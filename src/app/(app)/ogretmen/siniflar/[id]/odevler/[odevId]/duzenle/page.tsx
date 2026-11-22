import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { assignmentFormDefaults } from "@/lib/assignment";
import { updateAssignmentAction } from "@/server/actions/assignments";
import { personalizationAllowed } from "@/server/assessments/config";
import { studentImagesEnabled } from "@/server/images/config";
import { getTeacherAssignment, listAssignableVersions } from "@/server/queries/assignments";
import { AssignmentForm } from "../../assignment-form";

export const metadata: Metadata = { title: "Ödevi düzenle" };

export default function EditAssignmentPage({ params }: PageProps<"/ogretmen/siniflar/[id]/odevler/[odevId]/duzenle">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <EditAssignment params={params} />
    </Suspense>
  );
}

async function EditAssignment({ params }: Pick<PageProps<"/ogretmen/siniflar/[id]/odevler/[odevId]/duzenle">, "params">) {
  const { id, odevId } = await params;
  const { assignment: a, classroom, status } = await getTeacherAssignment(id, odevId);
  const versions = await listAssignableVersions(a.personaVersionId);
  const back = `/ogretmen/siniflar/${classroom.id}/odevler/${a.id}`;

  return (
    <div className="grid gap-6">
      <Link href={back} className="text-sm text-muted-foreground hover:underline">
        ← {a.title}
      </Link>
      <PageHeader
        title="Ödevi düzenle"
        description={
          status === "published"
            ? "Ödev yayımlandı. Kaydettiğinizde öğrencilerin bir sonraki mesajı yeni ayarlarla yeni bir konuşma başlatır; önceki konuşmalar eski ayarlarıyla saklanır."
            : "Taslağı düzenliyorsunuz."
        }
      />
      {status === "archived" ? (
        <p className="text-sm text-muted-foreground">Arşivlenmiş bir ödev düzenlenemez. Önce arşivden çıkarın.</p>
      ) : (
        <AssignmentForm
          // The revision makes a save from an outdated tab fail instead of overwriting newer changes.
          action={updateAssignmentAction.bind(null, a.id, a.revision)}
          defaults={assignmentFormDefaults(a)}
          versions={versions}
          submitLabel="Kaydet"
          cancelHref={back}
          imagesAvailable={(await studentImagesEnabled())}
          personalization={{ gate: await personalizationAllowed(), classEnabled: classroom.personalizationEnabled }}
        />
      )}
    </div>
  );
}
