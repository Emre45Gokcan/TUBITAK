import { DownloadIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/action-button";
import { AssignmentStatusBadge } from "@/components/assignment-status";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { RenameResourceForm, ResourceUploadForm } from "@/components/resources/forms";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { RESOURCE_KIND_LABELS, SOURCES_MODE_LABELS, formatBytes } from "@/lib/resources";
import { deleteResourceAction, setResourceArchivedAction } from "@/server/actions/resources";
import { getResourceDetail } from "@/server/queries/resources";

export const metadata: Metadata = { title: "Kaynak" };

type Params = PageProps<"/ogretmen/siniflar/[id]/kaynaklar/[kaynakId]">;

const EVENT_LABELS: Record<string, string> = {
  "resource.upload": "Yüklendi",
  "resource.replace": "Dosya değiştirildi",
  "resource.rename": "Başlık değiştirildi",
  "resource.archive": "Arşivlendi",
  "resource.restore": "Arşivden çıkarıldı",
};

export default function ResourcePage({ params }: Params) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Resource params={params} />
    </Suspense>
  );
}

async function Resource({ params }: Pick<Params, "params">) {
  const { id, kaynakId } = await params;
  const { classroom, gates, resource: r, chunks, usedBy, events } = await getResourceDetail(id, kaynakId);
  const library = `/ogretmen/siniflar/${classroom.id}/kaynaklar`;

  return (
    <div className="grid gap-6">
      <Link href={library} className="text-sm text-muted-foreground hover:underline">
        ← Ders kaynakları · {classroom.name}
      </Link>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {r.title}
            {r.archivedAt ? <Badge variant="secondary">Arşivlenmiş</Badge> : <Badge variant="outline">Etkin</Badge>}
          </span>
        }
        description={`${RESOURCE_KIND_LABELS[r.kind]} · ${formatBytes(r.byteSize)}${r.pageCount ? ` · ${r.pageCount} sayfa` : ""} · ${r.chunkCount} parça · sürüm ${r.version} · Son değişiklik: ${formatDateTime(r.updatedAt)}`}
        actions={
          <>
            {gates.storageConfigured && (
              <a href={`/api/ogretmen/siniflar/${classroom.id}/kaynaklar/${r.id}/dosya`} className={buttonVariants({ variant: "outline" })}>
                <DownloadIcon aria-hidden />
                Dosyayı indir
              </a>
            )}
            <ActionButton
              action={setResourceArchivedAction}
              fields={{ resourceId: r.id, archived: r.archivedAt ? "false" : "true" }}
              variant="outline"
            >
              {r.archivedAt ? "Arşivden çıkar" : "Arşivle"}
            </ActionButton>
            <ActionButton
              action={deleteResourceAction}
              fields={{ resourceId: r.id }}
              variant="destructive"
              confirm={{
                title: "Kaynak silinsin mi?",
                description:
                  "Dosya, parçaları ve ödevlerdeki seçimi silinir. Öğrencilerin önceki yanıtlarının altında gösterilen bu kaynağa ait alıntılar da kaldırılır. Bu işlem geri alınamaz.",
                confirmLabel: "Sil",
              }}
            >
              Sil
            </ActionButton>
          </>
        }
      />

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Başlık ve dosya</CardTitle>
            <CardDescription>
              Başlık, robot bu kaynağı kullandığında öğrencilere gösterilir. Dosyayı değiştirdiğinizde ödevlerdeki seçim
              korunur; eski parçalar hemen kullanımdan kalkar ve eski dosya silinir.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-6">
            <RenameResourceForm resourceId={r.id} title={r.title} />
            {gates.enabled && !classroom.archivedAt && <ResourceUploadForm classroomId={classroom.id} resourceId={r.id} />}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Kullanıldığı ödevler</CardTitle>
            <CardDescription>
              Kaynak yalnızca burada listelenen ödevlerde, kaynak kullanımı açıksa ve kaynak arşivlenmemişse kullanılır.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {usedBy.length === 0 ? (
              <p className="text-sm text-muted-foreground">Henüz hiçbir ödevde seçilmedi. Ödev sayfasındaki “Ders kaynakları” bölümünden seçebilirsiniz.</p>
            ) : (
              <ul className="grid gap-2 text-sm" data-testid="resource-used-by">
                {usedBy.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-2">
                    <Link href={`/ogretmen/siniflar/${classroom.id}/odevler/${a.id}`} className="underline underline-offset-2">
                      {a.title}
                    </Link>
                    <AssignmentStatusBadge status={a.status} />
                    <span className="text-muted-foreground">· {SOURCES_MODE_LABELS[a.sourcesMode]}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Robotun görebileceği parçalar</CardTitle>
          <CardDescription>
            Dosyadan çıkarılan metin, aranabilir parçalara bölündü. Sunucu, öğrencinin mesajıyla eşleşen en fazla 4 parçayı
            robota verir.{r.chunkCount > chunks.length ? ` İlk ${chunks.length} parça gösteriliyor (toplam ${r.chunkCount}).` : ""}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="grid gap-2" data-testid="resource-chunks">
            {chunks.map((chunk) => (
              <li key={chunk.ordinal} className="rounded-lg border p-2 text-sm">
                <details>
                  <summary className="cursor-pointer text-xs text-muted-foreground">
                    Parça {chunk.ordinal + 1}
                    {chunk.page ? ` · s. ${chunk.page}` : ""}
                    {chunk.heading ? ` · ${chunk.heading}` : ""} · {chunk.content.slice(0, 90)}
                    {chunk.content.length > 90 ? "…" : ""}
                  </summary>
                  <p className="mt-2 whitespace-pre-line break-words">{chunk.content}</p>
                </details>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Değişiklik kaydı</CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="grid gap-2 text-sm">
            {events.map((e) => (
              <li key={e.id} className="flex flex-wrap justify-between gap-2 border-b pb-2 last:border-0">
                <span>
                  {EVENT_LABELS[e.action] ?? e.action}
                  {typeof e.details.version === "number" ? ` (sürüm ${e.details.version})` : ""}
                </span>
                <span className="text-xs text-muted-foreground">{formatDateTime(e.createdAt)}</span>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}
