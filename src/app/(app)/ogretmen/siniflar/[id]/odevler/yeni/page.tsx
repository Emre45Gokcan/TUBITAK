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

export default function NewAssignmentPage({ params, searchParams }: PageProps<"/ogretmen/siniflar/[id]/odevler/yeni">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <NewAssignment params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function NewAssignment({
  params,
  searchParams,
}: Pick<PageProps<"/ogretmen/siniflar/[id]/odevler/yeni">, "params" | "searchParams">) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const [{ viewer, classroom }, versions] = await Promise.all([getManagedClassroom(id), listAssignableVersions()]);
  // "?persona=<version id>" (from a persona's page): preselected only if it is one of the
  // teacher's assignable versions; anything else falls back to the first option.
  const requested = typeof query.persona === "string" ? query.persona : undefined;
  const preselected = versions.find((v) => v.id === requested)?.id ?? versions[0]?.id;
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
          defaults={assignmentFormDefaults(null, preselected)}
          versions={versions}
          submitLabel="Taslak olarak kaydet"
          cancelHref={back}
          imagesAvailable={(await studentImagesEnabled())}
          personalization={{ gate: await personalizationAllowed(), classEnabled: classroom.personalizationEnabled }}
        />
      ) : (
        <p className="text-sm text-muted-foreground">Arşivlenmiş bir sınıfa ödev eklenemez.</p>
      )}
    </div>
  );
}
