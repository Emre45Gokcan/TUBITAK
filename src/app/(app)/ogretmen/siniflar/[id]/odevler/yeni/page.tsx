import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { assignmentFormDefaults } from "@/lib/assignment";
import { createAssignmentAction } from "@/server/actions/assignments";
import { personalizationAllowed } from "@/server/assessments/config";
import { studentImagesEnabled } from "@/server/images/config";
import { listAssignableVersions } from "@/server/queries/assignments";
import { getManagedClassroom } from "@/server/queries/classrooms";
import { AssignmentForm } from "../assignment-form";

export const metadata: Metadata = { title: "Yeni ödev" };

export default function NewAssignmentPage({ params }: PageProps<"/ogretmen/siniflar/[id]/odevler/yeni">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <NewAssignment params={params} />
    </Suspense>
  );
}

async function NewAssignment({ params }: Pick<PageProps<"/ogretmen/siniflar/[id]/odevler/yeni">, "params">) {
  const { id } = await params;
  const [{ viewer, classroom }, versions] = await Promise.all([getManagedClassroom(id), listAssignableVersions()]);
  const back = `/ogretmen/siniflar/${classroom.id}`;
  const canCreate = viewer.role === "teacher" && viewer.id === classroom.teacherId && !classroom.archivedAt;

  return (
    <div className="grid gap-6">
      <Link href={back} className="text-sm text-muted-foreground hover:underline">
        ← {classroom.name}
      </Link>
      <PageHeader
        title="Yeni ödev"
        description="Taslak olarak kaydedilir; öğrenciler ödevi ancak siz yayımladıktan sonra görür."
      />
      {canCreate ? (
        <AssignmentForm
          action={createAssignmentAction.bind(null, classroom.id)}
          defaults={assignmentFormDefaults(null, versions[0]?.id)}
          versions={versions}
          submitLabel="Taslak olarak kaydet"
          cancelHref={back}
          imagesAvailable={studentImagesEnabled()}
          personalization={{ gate: personalizationAllowed(), classEnabled: classroom.personalizationEnabled }}
        />
      ) : (
        <p className="text-sm text-muted-foreground">Arşivlenmiş bir sınıfa ödev eklenemez.</p>
      )}
    </div>
  );
}
