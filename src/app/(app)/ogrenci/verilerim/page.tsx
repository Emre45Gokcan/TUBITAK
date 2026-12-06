import { DownloadIcon, ShieldCheckIcon } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatDateTime } from "@/lib/format";
import { formatBytes } from "@/lib/image-format";
import { SUBJECT_LABELS, type Subject } from "@/lib/persona";
import { getMyDataOverview } from "@/server/queries/privacy";
import { DeletionRequestForm } from "./deletion-form";

export const metadata: Metadata = { title: "Verilerim" };

const STATUS = { pending: "Bekliyor", completed: "Tamamlandı", rejected: "Reddedildi" } as const;

export default function MyDataPage() {
  return (
    <div className="grid gap-6">
      <PageHeader
        icon={ShieldCheckIcon}
        title="Verilerim"
        description="Web robotuyla yaptığın konuşmalardan neyin saklandığı, ne kadar süre saklandığı ve kimin görebildiği."
      />
      <Suspense fallback={<PageSkeleton />}>
        <MyData />
      </Suspense>
    </div>
  );
}

async function MyData() {
  const { classes, images, imagesShownLimit, assessments, quizzes, quizRetentionDays, deletionScopes, requests, pending } = await getMyDataOverview();
  const totalImages = classes.reduce((sum, c) => sum + c.images, 0);
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Saklanan konuşmalar</CardTitle>
          <CardDescription>
            Yazdığın ya da sesinden yazıya çevrilen mesajlar, ödevlerde gönderdiğin fotoğraflar ve robotun yanıtları
            saklanır. Ses kayıtların saklanmaz. Konuşmalar fotoğraflarıyla birlikte, son mesajdan sonra sınıfın saklama
            süresi dolunca otomatik silinir.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {classes.length === 0 ? (
            <p className="text-sm text-muted-foreground">Saklanan bir konuşman yok.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table data-testid="my-data" stacked>
                <TableHeader>
                  <TableRow>
                    <TableHead>Sınıf</TableHead>
                    <TableHead className="text-right">Konuşma</TableHead>
                    <TableHead className="text-right">Mesaj</TableHead>
                    <TableHead className="text-right">Fotoğraf</TableHead>
                    <TableHead>Saklama</TableHead>
                    <TableHead>Öğretmen konuşmaları okuyabilir mi?</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {classes.map((c) => (
                    <TableRow key={c.classroomId}>
                      <TableCell className="max-sm:font-medium">{c.classroomName}</TableCell>
                      <TableCell label="Konuşma" className="text-right tabular-nums">{c.conversations}</TableCell>
                      <TableCell label="Mesaj" className="text-right tabular-nums">{c.messages}</TableCell>
                      <TableCell label="Fotoğraf" className="text-right tabular-nums">{c.images}</TableCell>
                      <TableCell label="Saklama">Son mesajdan {c.retentionDays} gün</TableCell>
                      <TableCell label="Öğretmen konuşmaları okuyabilir mi?">
                        {c.transcriptAccess ? "Evet (okul onayıyla)" : "Hayır, yalnızca sayısal özetler"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <a href="/api/ogrenci/verilerim" download className={`${buttonVariants({ variant: "outline" })} mt-4`}>
            <DownloadIcon aria-hidden />
            Konuşmalarımı indir (JSON)
          </a>
          <p className="mt-2 text-xs text-muted-foreground" data-testid="authorized-access-note">
            İndirme; konuşmalarını, ölçme sonuçlarını ve mini değerlendirme yanıtlarını (puan ve geri bildirim öğretmenin
            paylaştıktan sonra) içerir. Öğretmenin henüz paylaşmadığı değerlendirmeler ve öğretmenine sunulan yapay zekâ puan
            önerileri burada yer almaz; bunlar dahil tüm kayıtlarını görmek istersen okul yönetimine yazılı başvurabilirsin.
          </p>
        </CardContent>
      </Card>

      {totalImages > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Fotoğrafların</CardTitle>
            <CardDescription>
              Robota gönderdiğin fotoğraflar, konum ve kamera bilgileri silinmiş hâlleriyle saklanır. Sınıftan ayrılsan
              bile buradan indirebilirsin; konuşmaları silinince fotoğraflar da silinir.
              {totalImages > images.length && ` En yeni ${imagesShownLimit} fotoğraf gösteriliyor; tamamı JSON indirmesinde listelenir.`}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-2 text-sm" data-testid="my-images">
              {images.map((image) => (
                <li key={image.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2">
                  <span>
                    {image.classroomName} · {formatDateTime(image.createdAt)}
                    <span className="ml-2 text-xs text-muted-foreground">
                      {image.width}×{image.height} · {formatBytes(image.byteSize)}
                    </span>
                  </span>
                  <a
                    href={`/api/ogrenci/verilerim/gorseller/${image.id}`}
                    download
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                  >
                    <DownloadIcon aria-hidden />
                    İndir
                  </a>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {assessments.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Ölçme sonuçların</CardTitle>
            <CardDescription>
              Öğretmenlerinin aktardığı sınav ve ölçme sonuçları. Yalnızca sen ve o sınıfın öğretmeni görebilir. Bir sonuç o
              ölçmedeki performansındır, kalıcı düzeyin değildir. Bir sonuç yanlışsa öğretmeninden düzeltmesini iste.
              Sonuçlar konuşmalardan ayrı, okulun belirlediği süre boyunca saklanır.
            </CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table data-testid="my-assessments" stacked>
              <TableHeader>
                <TableRow>
                  <TableHead>Sınıf</TableHead>
                  <TableHead>Tarih</TableHead>
                  <TableHead>Ölçme</TableHead>
                  <TableHead>Ders · Konu</TableHead>
                  <TableHead className="text-right">Puan</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {assessments.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="max-sm:font-medium">{a.classroomName}</TableCell>
                    <TableCell label="Tarih">{formatDate(a.date)}</TableCell>
                    <TableCell label="Ölçme">{a.title}</TableCell>
                    <TableCell label="Ders · Konu">
                      {SUBJECT_LABELS[a.subject as Subject] ?? a.subject} · {a.topic}
                    </TableCell>
                    <TableCell label="Puan" className="text-right tabular-nums">
                      {a.score.toLocaleString("tr-TR")}/{a.maxScore.toLocaleString("tr-TR")}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {quizzes.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Mini değerlendirme yanıtların</CardTitle>
            <CardDescription>
              Öğretmenlerinin hazırladığı kısa değerlendirmelere verdiğin yanıtlar ve sonuçları. Resmî ölçme sonuçlarından
              ayrıdır, gönderildikten {quizRetentionDays} gün sonra otomatik silinir. Ayrıntıları dışa aktarmada bulabilirsin.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-1 text-sm" data-testid="my-quiz-data">
              {quizzes.map((q) => (
                <li key={q.classroomId}>
                  {q.classroomName}: {q.attempts} gönderim
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Silme talebi</CardTitle>
          <CardDescription>
            Konuşmalarının ve mini değerlendirme yanıtlarının saklama süresinden önce silinmesini isteyebilirsin; istersen
            ölçme sonuçlarını da ekleyebilirsin.
            Talebini okul yöneticisi inceler; tamamlanınca seçtiğin veriler ve onlara bağlı her şey (fotoğraflar dahil)
            silinir.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {pending ? (
            <p className="text-sm">Bekleyen bir talebin var. Sonuçlanınca yeni talep oluşturabilirsin.</p>
          ) : (
            <DeletionRequestForm classes={deletionScopes} hasAssessments={assessments.length > 0} />
          )}
          {requests.length > 0 && (
            <ul className="grid gap-2 text-sm" data-testid="my-requests">
              {requests.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-lg border p-2">
                  <Badge variant={r.status === "pending" ? "secondary" : "outline"}>{STATUS[r.status]}</Badge>
                  <span>{r.classroomName ? `Yalnızca: ${r.classroomName}` : "Tüm sınıflar"}</span>
                  <span className="text-xs text-muted-foreground">{formatDateTime(r.createdAt)}</span>
                  {r.status === "completed" && (
                    <span className="text-xs">
                      ({r.deletedSessions} konuşma
                      {r.deletedQuizAttempts !== null && `, ${r.deletedQuizAttempts} değerlendirme gönderimi`}
                      {r.deletedAssessments !== null && `, ${r.deletedAssessments} ölçme sonucu`} silindi)
                    </span>
                  )}
                  {r.status === "rejected" && r.resolution && <span className="text-xs">Gerekçe: {r.resolution}</span>}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  );
}
