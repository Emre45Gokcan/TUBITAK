import { BookOpenIcon, ShieldCheckIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/action-button";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { ResourceUploadForm } from "@/components/resources/forms";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate } from "@/lib/format";
import { RESOURCE_KIND_LABELS, RETRIEVAL_RULE, formatBytes } from "@/lib/resources";
import { deleteResourceAction, setResourceArchivedAction } from "@/server/actions/resources";
import { getResourceLibrary } from "@/server/queries/resources";

export const metadata: Metadata = { title: "Ders kaynakları" };

type Params = PageProps<"/ogretmen/siniflar/[id]/kaynaklar">;

export default function ResourcesPage({ params }: Params) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Resources params={params} />
    </Suspense>
  );
}

async function Resources({ params }: Pick<Params, "params">) {
  const { id } = await params;
  const data = await getResourceLibrary(id);
  const base = `/ogretmen/siniflar/${data.classroom.id}/kaynaklar`;
  const archivedClass = Boolean(data.classroom.archivedAt);

  return (
    <div className="grid gap-6">
      <Link href={`/ogretmen/siniflar/${data.classroom.id}`} className="text-sm text-muted-foreground hover:underline">
        ← {data.classroom.name}
      </Link>
      <PageHeader
        title="Ders kaynakları"
        description={`${data.classroom.name} · Robot, yalnızca sizin seçtiğiniz ödevlerde bu materyallerden eşleşen parçaları kullanır.`}
      />

      <Alert>
        <ShieldCheckIcon />
        <AlertDescription>
          Dosyalar gizli depolanır; öğrenciler dosyayı ya da bağlantısını hiçbir zaman görmez, yalnızca robotun kullandığı
          bölümün başlığını, sayfasını ve kısa bir alıntısını görür. Kaynaklar yalnızca bu sınıfın ödevlerinde, ödevde
          seçildiklerinde kullanılır. Öğrencilere ait kişisel bilgi (ad, not, numara) içeren dosyalar yüklemeyin.
          {"Taranmış (görüntü) PDF'ler şimdilik desteklenmez."}
        </AlertDescription>
      </Alert>

      {!data.gates.enabled ? (
        <p className="text-sm text-muted-foreground" data-testid="resources-disabled">
          Ders kaynakları bu ortamda henüz kullanıma açılmadı{data.resources.length ? "; mevcut kaynaklar ödevlerde kullanılmıyor." : "."}
        </p>
      ) : (
        !archivedClass && (
          <Card>
            <CardHeader>
              <CardTitle>Kaynak yükle</CardTitle>
              <CardDescription>
                Dosya yüklenirken sunucuda kontrol edilir, metni çıkarılır ve aranabilir parçalara bölünür. Şifreli, betik
                içeren, bozuk ya da metni olmayan dosyalar reddedilir. Bir sınıfta en fazla {data.limits.maxPerClass} kaynak
                olabilir.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ResourceUploadForm classroomId={data.classroom.id} />
            </CardContent>
          </Card>
        )
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BookOpenIcon className="size-4" aria-hidden />
            Kaynaklar ({data.resources.length})
          </CardTitle>
          <CardDescription>{RETRIEVAL_RULE}</CardDescription>
        </CardHeader>
        <CardContent>
          {data.resources.length === 0 ? (
            <p className="text-sm text-muted-foreground">Henüz kaynak yüklenmedi.</p>
          ) : (
            <Table data-testid="resource-list">
              <TableHeader>
                <TableRow>
                  <TableHead>Başlık</TableHead>
                  <TableHead>Tür</TableHead>
                  <TableHead className="text-right">Parça</TableHead>
                  <TableHead className="text-right">Ödev</TableHead>
                  <TableHead className="text-right">Son 30 gün kaynak gösterimi</TableHead>
                  <TableHead>Durum</TableHead>
                  <TableHead className="sr-only">İşlemler</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.resources.map((r) => (
                  <TableRow key={r.id} data-testid={`resource-row-${r.id}`}>
                    <TableCell className="max-w-72 whitespace-normal">
                      <Link href={`${base}/${r.id}`} className="font-medium underline underline-offset-2">
                        {r.title}
                      </Link>
                      <div className="text-xs text-muted-foreground">
                        {formatBytes(r.byteSize)}
                        {r.pageCount ? ` · ${r.pageCount} sayfa` : ""} · sürüm {r.version} · {formatDate(r.updatedAt)}
                      </div>
                    </TableCell>
                    <TableCell>{RESOURCE_KIND_LABELS[r.kind]}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.chunkCount}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.assignments}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.citedLast30Days}</TableCell>
                    <TableCell>
                      {r.archivedAt ? <Badge variant="secondary">Arşivlenmiş</Badge> : <Badge variant="outline">Etkin</Badge>}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap justify-end gap-2">
                        <ActionButton
                          action={setResourceArchivedAction}
                          fields={{ resourceId: r.id, archived: r.archivedAt ? "false" : "true" }}
                          variant="outline"
                          size="sm"
                        >
                          {r.archivedAt ? "Arşivden çıkar" : "Arşivle"}
                        </ActionButton>
                        <ActionButton
                          action={deleteResourceAction}
                          fields={{ resourceId: r.id }}
                          variant="destructive"
                          size="sm"
                          confirm={{
                            title: "Kaynak silinsin mi?",
                            description:
                              "Dosya, parçaları ve ödevlerdeki seçimi silinir. Öğrencilerin önceki yanıtlarının altında gösterilen bu kaynağa ait alıntılar da kaldırılır. Bu işlem geri alınamaz.",
                            confirmLabel: "Sil",
                          }}
                        >
                          Sil
                        </ActionButton>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
