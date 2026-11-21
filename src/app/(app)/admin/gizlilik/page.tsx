import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionButton } from "@/components/action-button";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Pagination } from "@/components/pagination";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime } from "@/lib/format";
import { completeDeletionRequestAction, runRetentionCleanupAction } from "@/server/actions/privacy";
import { getRetentionStatus, listDeletionRequests } from "@/server/queries/privacy";
import { RejectRequestForm } from "./reject-form";

export const metadata: Metadata = { title: "Gizlilik" };

const STATUS = { pending: "Bekliyor", completed: "Tamamlandı", rejected: "Reddedildi" } as const;

export default function AdminPrivacyPage({ searchParams }: PageProps<"/admin/gizlilik">) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Gizlilik" description="Saklama süreleri, otomatik temizlik ve öğrencilerin silme talepleri." />
      <Suspense fallback={<PageSkeleton />}>
        <Privacy searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Privacy({ searchParams }: Pick<PageProps<"/admin/gizlilik">, "searchParams">) {
  const sp = await searchParams;
  const [status, requests] = await Promise.all([
    getRetentionStatus(),
    listDeletionRequests(typeof sp.sayfa === "string" ? sp.sayfa : undefined),
  ]);
  const last = status.lastRun?.details as Record<string, number> | undefined;

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Saklama ve otomatik temizlik</CardTitle>
          <CardDescription>
            Varsayılan: web robotu konuşmaları son mesajdan {status.defaultDays} gün, fiziksel robot geçmişi{" "}
            {status.robotDays} gün, ölçme sonuçları ölçme tarihinden {status.assessmentDays} gün (konuşmalardan ayrı). Bu değerler geçici geliştirme varsayılanlarıdır, yasal süre değildir; okulla
            belirlenmelidir. Sınıf bazında süre, sınıf sayfasından değiştirilir. Temizlik web robotu kullanılırken en
            fazla saatte bir kendiliğinden çalışır.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm">
          <p data-testid="last-cleanup">
            Son temizlik:{" "}
            {status.lastRun
              ? `${formatDateTime(status.lastRun.createdAt)} · ${last?.learningSessions ?? 0} konuşma, ${last?.robotMessages ?? 0} robot mesajı, ${(last?.companionAudio ?? 0) + (last?.robotAudio ?? 0)} ses dosyası silindi`
              : "henüz çalışmadı"}
          </p>
          <p className="text-muted-foreground">
            Konuşma metinlerine öğretmen erişimi platform düzeyinde: {status.transcriptGate ? "açılabilir" : "kapalı (TRANSCRIPT_ACCESS_ENABLED)"}.
          </p>
          <div>
            <ActionButton
              action={runRetentionCleanupAction}
              fields={{}}
              variant="outline"
              confirm={{
                title: "Temizlik şimdi çalıştırılsın mı?",
                description: "Saklama süresi dolmuş konuşmalar ve onlara bağlı veriler kalıcı olarak silinir.",
                confirmLabel: "Çalıştır",
              }}
            >
              Temizliği şimdi çalıştır
            </ActionButton>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Silme talepleri</CardTitle>
          <CardDescription>
            Tamamlanan talepte öğrencinin kapsamdaki konuşmaları, mesajları, ses dosyaları ve öğretmen
            değerlendirmeleri silinir. Talep kaydında yalnızca tarih ve silinen konuşma sayısı kalır.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {requests.rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">Silme talebi yok.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table data-testid="deletion-requests">
                <TableHeader>
                  <TableRow>
                    <TableHead>Öğrenci</TableHead>
                    <TableHead>Kapsam</TableHead>
                    <TableHead>Durum</TableHead>
                    <TableHead>Tarih</TableHead>
                    <TableHead className="text-right">
                      <span className="sr-only">İşlemler</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {requests.rows.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <span className="grid">
                          {r.studentName}
                          <span className="text-xs text-muted-foreground">{r.studentEmail}</span>
                        </span>
                      </TableCell>
                      <TableCell>{r.scoped ? (r.classroomName ?? "Silinmiş sınıf") : "Tüm sınıflar"}</TableCell>
                      <TableCell>
                        <Badge variant={r.status === "pending" ? "secondary" : "outline"}>{STATUS[r.status]}</Badge>
                        {r.status === "completed" && (
                          <span className="ml-2 text-xs">
                            {r.deletedSessions} konuşma
                            {r.deletedAssessments !== null && `, ${r.deletedAssessments} ölçme sonucu`}
                          </span>
                        )}
                        {r.status === "pending" && r.includeAssessments && (
                          <span className="ml-2 text-xs">ölçme sonuçları dahil</span>
                        )}
                      </TableCell>
                      <TableCell>{formatDateTime(r.createdAt)}</TableCell>
                      <TableCell className="text-right">
                        {r.status === "pending" && (
                          <div className="flex flex-wrap justify-end gap-2">
                            <ActionButton
                              action={completeDeletionRequestAction}
                              fields={{ requestId: r.id }}
                              variant="destructive"
                              size="sm"
                              confirm={{
                                title: "Konuşmalar silinsin mi?",
                                description: "Öğrencinin kapsamdaki tüm konuşmaları kalıcı olarak silinir. Geri alınamaz.",
                                confirmLabel: "Sil ve tamamla",
                              }}
                            >
                              Sil ve tamamla
                            </ActionButton>
                            <RejectRequestForm requestId={r.id} />
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <Pagination basePath="/admin/gizlilik" params={{}} page={requests.page} pageCount={requests.pageCount} />
        </CardContent>
      </Card>
    </>
  );
}
