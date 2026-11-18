import { DownloadIcon, InfoIcon, LightbulbIcon, SparklesIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/action-button";
import { AssessmentImportForm } from "@/components/assessments/import-form";
import { PercentBar, RangeBar, RangeLegend } from "@/components/assessments/result-charts";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ASSESSMENT_COLUMNS, IMPORT_STATUS_LABELS } from "@/lib/assessment";
import { formatDate, formatDateTime } from "@/lib/format";
import { SUBJECT_LABELS, type Subject } from "@/lib/persona";
import { cn } from "@/lib/utils";
import { setPersonalizationAction } from "@/server/actions/assessments";
import { getAssessmentOverview } from "@/server/queries/assessments";

export const metadata: Metadata = { title: "Ölçme sonuçları" };

type Params = PageProps<"/ogretmen/siniflar/[id]/olcme">;

const subjectLabel = (s: string) => SUBJECT_LABELS[s as Subject] ?? s;

export default function AssessmentsPage({ params, searchParams }: Params) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Assessments params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Assessments({ params, searchParams }: Params) {
  const { id } = await params;
  const { ders } = await searchParams;
  const data = await getAssessmentOverview(id, { subject: typeof ders === "string" ? ders : undefined });
  const base = `/ogretmen/siniflar/${data.classroom.id}/olcme`;
  const archived = Boolean(data.classroom.archivedAt);

  return (
    <div className="grid gap-6">
      <Link href={`/ogretmen/siniflar/${data.classroom.id}`} className="text-sm text-muted-foreground hover:underline">
        ← {data.classroom.name}
      </Link>
      <PageHeader
        title="Ölçme sonuçları"
        description={`${data.classroom.name} · Sonuçlar ölçme tarihinden ${data.retentionDays} gün sonra otomatik silinir (konuşma saklama süresinden ayrı).`}
      />

      {!data.enabled ? (
        <p className="text-sm text-muted-foreground">Ölçme sonuçları bu ortamda henüz kullanıma açılmadı.</p>
      ) : (
        <>
          <Alert>
            <InfoIcon />
            <AlertDescription>
              Burada yalnızca sizin yüklediğiniz ölçme sonuçları ve onlardan hesaplanan sayılar vardır; yapay zekâ
              kullanılmaz. Bir sonuç, öğrencinin o ölçmedeki performansıdır, kalıcı düzeyi değildir. Yalnızca sınıfa şu
              an kayıtlı öğrenciler gösterilir.
            </AlertDescription>
          </Alert>

          {!archived && (
            <Card>
              <CardHeader>
                <CardTitle>Sonuç aktar</CardTitle>
                <CardDescription>
                  Şablonu indirin, her öğrenci satırına ölçme bilgilerini girin ve yükleyin. Öğrenciler yalnızca
                  şablondaki <code>student_id</code> ile eşleştirilir; ad yalnızca kontrol içindir. Sınıf bu sayfadan
                  belirlenir, dosyadan değil. Yüklemeden sonra bir önizleme görürsünüz; onaylamadan hiçbir şey kaydedilmez.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4">
                <div className="flex flex-wrap gap-2">
                  <a href={`/api/ogretmen/siniflar/${data.classroom.id}/olcme/sablon?format=xlsx`} download className={buttonVariants({ variant: "outline", size: "sm" })}>
                    <DownloadIcon aria-hidden />
                    Şablon (.xlsx)
                  </a>
                  <a href={`/api/ogretmen/siniflar/${data.classroom.id}/olcme/sablon?format=csv`} download className={buttonVariants({ variant: "outline", size: "sm" })}>
                    <DownloadIcon aria-hidden />
                    Şablon (.csv, UTF-8)
                  </a>
                </div>
                <p className="text-xs text-muted-foreground">
                  Sütunlar: {ASSESSMENT_COLUMNS.join(", ")}. Tarih GG.AA.YYYY ya da YYYY-AA-GG; ders adı ya da kodu
                  (ör. Matematik / matematik). En fazla 2.000 satır. Formüller okunmaz; makro içeren dosyalar kabul edilmez.
                </p>
                <AssessmentImportForm classroomId={data.classroom.id} />
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2">
                <SparklesIcon className="size-4" aria-hidden />
                Ölçme sonuçlarıyla kişiselleştirme
                <Badge variant={data.classroom.personalizationEnabled ? "outline" : "secondary"} data-testid="personalization-status">
                  {data.classroom.personalizationEnabled ? "Sınıfta açık" : "Kapalı"}
                </Badge>
              </CardTitle>
              <CardDescription>
                Açıkken, kişiselleştirmeyi ayrıca açtığınız ödevlerde robot, öğrencinin o ödevin ders ve konusundaki en
                fazla 5 son sonucunu yalnızca konu, tarih ve sonuç aralığı (ör. %40-59) olarak alır. Ad, puan, başka
                öğrencilerin sonuçları ve not defterinin geri kalanı gönderilmez. Öğrencilere bu ödevlerde bildirilir.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 text-sm">
              {!data.personalizationGate && (
                <p className="text-muted-foreground">
                  Bu ortamda platform düzeyinde kapalı (PERSONALIZATION_ENABLED): ayar kaydedilir ama robota hiçbir sonuç
                  gönderilmez. Gerçek öğrencilerle kullanmadan önce okul izni, bilgilendirme ve hukuki dayanak gerekir.
                </p>
              )}
              {!archived && (
                <div>
                  <ActionButton
                    action={setPersonalizationAction}
                    fields={{ classroomId: data.classroom.id, enabled: String(!data.classroom.personalizationEnabled) }}
                    variant="outline"
                    size="sm"
                    confirm={
                      data.classroom.personalizationEnabled
                        ? undefined
                        : {
                            title: "Kişiselleştirme bu sınıfta açılsın mı?",
                            description:
                              "Yalnızca kişiselleştirmeyi açtığınız ödevlerde, öğrencinin o konudaki sonuç aralıkları robota gönderilir. Okulunuzun izni ve öğrenci/veli bilgilendirmesi olmadan gerçek öğrencilerle kullanmayın.",
                            confirmLabel: "Sınıfta aç",
                          }
                    }
                  >
                    {data.classroom.personalizationEnabled ? "Sınıfta kapat" : "Sınıfta aç"}
                  </ActionButton>
                </div>
              )}
              <p>
                Kişiselleştirmesi açık ödevler:{" "}
                {data.personalizedAssignments.length
                  ? data.personalizedAssignments.map((a, i) => (
                      <span key={a.id}>
                        {i > 0 && ", "}
                        <Link href={`/ogretmen/siniflar/${data.classroom.id}/odevler/${a.id}`} className="underline underline-offset-2">
                          {a.title}
                        </Link>
                      </span>
                    ))
                  : "yok (ödev formundaki 4. bölümden açılır)"}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Konu bazında sonuçlar (ölçülen)</CardTitle>
              <CardDescription>
                {data.resultCount} sonuç. Ortalama, her sonucun yüzdesinin ortalamasıdır; dağılım sonuçların hangi
                aralıklarda olduğunu gösterir.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              {data.subjects.length > 1 && (
                <nav className="flex flex-wrap gap-2 text-sm" aria-label="Ders filtresi">
                  <Link href={base} className={cn(buttonVariants({ variant: data.subject ? "ghost" : "secondary", size: "sm" }))}>
                    Tüm dersler
                  </Link>
                  {data.subjects.map((s) => (
                    <Link
                      key={s}
                      href={`${base}?ders=${s}`}
                      className={cn(buttonVariants({ variant: data.subject === s ? "secondary" : "ghost", size: "sm" }))}
                    >
                      {subjectLabel(s)}
                    </Link>
                  ))}
                </nav>
              )}
              {data.topics.length === 0 ? (
                <p className="text-sm text-muted-foreground">Henüz sonuç yok.</p>
              ) : (
                <>
                  <RangeLegend />
                  <div className="overflow-x-auto">
                    <Table data-testid="topic-table">
                      <TableHeader>
                        <TableRow>
                          <TableHead>Ders</TableHead>
                          <TableHead>Konu</TableHead>
                          <TableHead className="text-right">Sonuç</TableHead>
                          <TableHead className="text-right">Öğrenci</TableHead>
                          <TableHead>Ortalama</TableHead>
                          <TableHead>Dağılım</TableHead>
                          <TableHead>Son ölçme</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.topics.map((t) => (
                          <TableRow key={`${t.subject}|${t.topic}`}>
                            <TableCell>{subjectLabel(t.subject)}</TableCell>
                            <TableCell>{t.topic}</TableCell>
                            <TableCell className="text-right tabular-nums">{t.results}</TableCell>
                            <TableCell className="text-right tabular-nums">{t.students}</TableCell>
                            <TableCell>
                              <PercentBar percent={t.averagePercent} />
                            </TableCell>
                            <TableCell>
                              <RangeBar ranges={t.ranges} total={t.results} />
                            </TableCell>
                            <TableCell>{formatDate(t.latestDate)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <LightbulbIcon className="size-4" aria-hidden />
                Ek destek faydalı olabilecek alanlar
              </CardTitle>
              <CardDescription>
                Sabit bir kuralla hesaplanır, yapay zekâ kullanılmaz ve bir not ya da değerlendirme değildir. Öğrenci için:
                bir konuda en az {data.rules.studentMinResults} sonuç ve son ikisi %{data.rules.studentBelowPercent}{" "}
                altı. Sınıf için: en az {data.rules.classMinStudents} öğrencinin son sonuçlarının ortalaması %
                {data.rules.classBelowPercent} altı. Tek bir düşük sonuç öneri oluşturmaz. Her önerinin altında
                dayandığı sonuçlar vardır. Kuralı{" "}
                <Link href={`/ogretmen/siniflar/${data.classroom.id}/kontrol#destek`} className="underline underline-offset-2">
                  kontrol merkezinden
                </Link>{" "}
                ayarlayabilirsiniz.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {data.suggestions.length === 0 ? (
                <p className="text-sm text-muted-foreground">Kurala uyan bir alan yok.</p>
              ) : (
                <ul className="grid gap-3" data-testid="suggestions">
                  {data.suggestions.map((s) => (
                    <li key={`${s.scope}|${s.subject}|${s.topic}|${s.student?.id ?? ""}`} className="grid gap-2 rounded-lg border p-3 text-sm">
                      <p>
                        <Badge variant="outline">{s.scope === "class" ? "Sınıf" : "Öğrenci"}</Badge>{" "}
                        <strong>
                          {subjectLabel(s.subject)} · {s.topic}
                        </strong>
                        {s.student && (
                          <>
                            {" · "}
                            <Link href={`${base}/ogrenci/${s.student.id}`} className="underline underline-offset-2">
                              {s.student.name}
                            </Link>
                          </>
                        )}
                      </p>
                      <p className="text-muted-foreground">{s.reason}</p>
                      <details>
                        <summary className="cursor-pointer text-xs text-muted-foreground">Dayandığı sonuçlar ({s.evidence.length})</summary>
                        <ul className="mt-2 grid gap-1 text-xs">
                          {s.evidence.map((e) => (
                            <li key={e.id}>
                              {formatDate(e.date)} · {e.title} · {s.scope === "class" && `${e.studentName} · `}
                              {e.score.toLocaleString("tr-TR")}/{e.maxScore.toLocaleString("tr-TR")} (%
                              {e.percent.toLocaleString("tr-TR")})
                            </li>
                          ))}
                        </ul>
                      </details>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Öğrenciler ({data.students.length})</CardTitle>
              <CardDescription>Bir öğrencinin tüm sonuçları, düzeltmeleri ve robota gidecek bağlam profil sayfasındadır.</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="grid gap-1 text-sm sm:grid-cols-2" data-testid="assessment-students">
                {data.students.map((s) => (
                  <li key={s.id} className="flex flex-wrap justify-between gap-2 rounded-md px-2 py-1 hover:bg-muted">
                    <Link href={`${base}/ogrenci/${s.id}`} className="underline underline-offset-2">
                      {s.name}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {s.results} sonuç{s.latest ? ` · son: ${formatDate(s.latest)}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Aktarım geçmişi</CardTitle>
              <CardDescription>Son {data.imports.length} yükleme. Yüklenen dosyalar saklanmaz; yalnızca sayılar kalır.</CardDescription>
            </CardHeader>
            <CardContent>
              {data.imports.length === 0 ? (
                <p className="text-sm text-muted-foreground">Henüz yükleme yok.</p>
              ) : (
                <div className="overflow-x-auto">
                  <Table data-testid="import-history">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Tarih</TableHead>
                        <TableHead>Dosya</TableHead>
                        <TableHead>Durum</TableHead>
                        <TableHead className="text-right">Satır</TableHead>
                        <TableHead className="text-right">Hatalı</TableHead>
                        <TableHead className="text-right">Eklenen</TableHead>
                        <TableHead className="text-right">Atlanan</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.imports.map((i) => (
                        <TableRow key={i.id}>
                          <TableCell>
                            <Link href={`${base}/aktarim/${i.id}`} className="underline underline-offset-2">
                              {formatDateTime(i.createdAt)}
                            </Link>
                          </TableCell>
                          <TableCell className="max-w-48 truncate">{i.fileName}</TableCell>
                          <TableCell>
                            {IMPORT_STATUS_LABELS[i.status]}
                            {i.status === "reverted" && i.revertedCount !== null && ` (${i.revertedCount} silindi)`}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{i.dataRows}</TableCell>
                          <TableCell className="text-right tabular-nums">{i.errorRows}</TableCell>
                          <TableCell className="text-right tabular-nums">{i.insertedCount ?? "–"}</TableCell>
                          <TableCell className="text-right tabular-nums">{i.skippedCount ?? "–"}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
