import { ClipboardCheckIcon, InfoIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { QuizMetaForm } from "@/components/quizzes/forms";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate } from "@/lib/format";
import { QUIZ_STATUS_LABELS, quizMetaFormValues } from "@/lib/quiz";
import { createQuizAction } from "@/server/actions/quizzes";
import { listManagedAssignments } from "@/server/queries/assignments";
import { listTeacherQuizzes } from "@/server/queries/quizzes";

export const metadata: Metadata = { title: "Mini değerlendirmeler" };

type Params = PageProps<"/ogretmen/siniflar/[id]/degerlendirmeler">;

export default function QuizzesPage({ params }: Params) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Quizzes params={params} />
    </Suspense>
  );
}

const pct = (n: number) => `%${n.toLocaleString("tr-TR", { maximumFractionDigits: 1 })}`;

async function Quizzes({ params }: Pick<Params, "params">) {
  const { id } = await params;
  const data = await listTeacherQuizzes(id);
  const assignments = (await listManagedAssignments(id)).filter((a) => a.status !== "archived");
  const base = `/ogretmen/siniflar/${data.classroom.id}/degerlendirmeler`;

  return (
    <div className="grid gap-6">
      <Link href={`/ogretmen/siniflar/${data.classroom.id}`} className="text-sm text-muted-foreground hover:underline">
        ← {data.classroom.name}
      </Link>
      <PageHeader
        title="Mini değerlendirmeler"
        description={`${data.classroom.name} · Kısa, biçimlendirici değerlendirmeler. Resmî ölçme sonuçlarından ayrıdır ve ${data.gates.retentionDays} gün sonra otomatik silinir.`}
      />

      <Alert>
        <InfoIcon />
        <AlertDescription>
          Öğrenme kanıtı burada yalnızca değerlendirme sonuçlarından gelir: robotla yapılan sohbet sayısı öğrenmenin kanıtı
          sayılmaz. Çoktan seçmeli sorular sunucudaki cevap anahtarıyla otomatik puanlanır; yazılı yanıtların puanını yalnızca
          siz verirsiniz (yapay zekâ önerisi isteğe bağlıdır ve onayınız olmadan kullanılmaz). Sonuçlar resmî ölçme
          kayıtlarına aktarılmaz.
        </AlertDescription>
      </Alert>

      {!data.gates.enabled ? (
        <p className="text-sm text-muted-foreground">Mini değerlendirmeler bu ortamda henüz kullanıma açılmadı.</p>
      ) : (
        !data.classroom.archivedAt && (
          <Card>
            <CardHeader>
              <CardTitle>Yeni mini değerlendirme</CardTitle>
              <CardDescription>Önce bilgileri ve ayarları girin; sorular bir sonraki sayfada eklenir. Yayımlayana kadar öğrenciler görmez.</CardDescription>
            </CardHeader>
            <CardContent>
              <QuizMetaForm
                action={createQuizAction.bind(null, data.classroom.id)}
                defaults={quizMetaFormValues(null)}
                assignments={assignments.map((a) => ({ id: a.id, title: a.title }))}
                submitLabel="Oluştur ve soru ekle"
              />
            </CardContent>
          </Card>
        )
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ClipboardCheckIcon className="size-4" aria-hidden />
            Değerlendirmeler ({data.quizzes.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {data.quizzes.length === 0 ? (
            <p className="text-sm text-muted-foreground">Henüz mini değerlendirme yok.</p>
          ) : (
            <Table data-testid="quiz-list">
              <TableHeader>
                <TableRow>
                  <TableHead>Başlık</TableHead>
                  <TableHead>Durum</TableHead>
                  <TableHead className="text-right">Soru</TableHead>
                  <TableHead className="text-right">Gönderim</TableHead>
                  <TableHead className="text-right">İnceleme bekleyen</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.quizzes.map((q) => (
                  <TableRow key={q.id}>
                    <TableCell className="max-w-80 whitespace-normal">
                      <Link href={`${base}/${q.id}`} className="font-medium underline underline-offset-2">
                        {q.title}
                      </Link>
                      <div className="text-xs text-muted-foreground">
                        {q.topic}
                        {q.assignmentTitle ? ` · Ödev: ${q.assignmentTitle}` : ""} · {formatDate(q.createdAt)}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={q.status === "published" ? "outline" : "secondary"}>
                        {QUIZ_STATUS_LABELS[q.status]}
                        {q.version ? ` · s${q.version}` : ""}
                      </Badge>
                      {q.unpublishedChanges && <div className="text-xs text-muted-foreground">Yayımlanmamış değişiklik var</div>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{q.items}</TableCell>
                    <TableCell className="text-right tabular-nums">{q.attempts}</TableCell>
                    <TableCell className="text-right tabular-nums">{q.awaitingReview}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Konulara göre öğrenme kanıtı</CardTitle>
          <CardDescription>
            Ölçülen sonuçlar: çoktan seçmeli otomatik puanlar ve sizin onayladığınız yazılı puanlar (yapay zekâ önerileri
            dahil değildir). Sınıf ortalaması ve kurala dayalı gösterge yalnızca en az {data.rules.classMinStudents} öğrencinin
            sonucu olduğunda gösterilir. Tek bir sonuç öğrencinin kalıcı düzeyi değildir.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {data.evidence.length === 0 ? (
            <p className="text-sm text-muted-foreground">Henüz puanlanmış değerlendirme yok.</p>
          ) : (
            data.evidence.map((topic) => (
              <section key={topic.topic} className="grid gap-2 rounded-lg border p-3" data-testid="topic-evidence">
                <h3 className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {topic.topic}
                  <span className="font-normal text-muted-foreground">· {topic.students} öğrenci</span>
                </h3>
                <p className="text-sm" data-testid="topic-class-average">
                  {topic.classAverage === null
                    ? `Sınıf ortalaması gösterilmiyor: en az ${data.rules.classMinStudents} öğrencinin sonucu gerekir.`
                    : `Sınıf ortalaması (son sonuçlar): ${pct(topic.classAverage)}`}
                  {topic.reviewSuggested && (
                    <Badge variant="secondary" className="ml-2">
                      Kurala dayalı gösterge: ortalama %{data.rules.classBelowPercent} altında; konunun tekrarı faydalı olabilir
                    </Badge>
                  )}
                </p>
                <ul className="grid gap-1 text-sm">
                  {topic.perStudent.map((s) => (
                    <li key={s.studentId}>
                      {s.name}: {s.results > 1 ? `${pct(s.firstPercent)} → ${pct(s.latestPercent)} (${s.results} sonuç)` : pct(s.latestPercent)}
                      <span className="text-xs text-muted-foreground"> · {formatDate(s.latestAt)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
