import { InfoIcon, SparklesIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/action-button";
import { CorrectionForm } from "@/components/assessments/correction-form";
import { PercentBar } from "@/components/assessments/result-charts";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { percentOf } from "@/lib/assessment";
import { formatDate, formatDateTime } from "@/lib/format";
import { SUBJECT_LABELS, type Subject } from "@/lib/persona";
import { deleteAssessmentAction } from "@/server/actions/assessments";
import { getStudentAssessmentProfile } from "@/server/queries/assessments";

export const metadata: Metadata = { title: "Öğrenci sonuçları" };

type Params = PageProps<"/ogretmen/siniflar/[id]/olcme/ogrenci/[ogrenciId]">;

const FIELD_LABELS: Record<string, string> = {
  title: "ad",
  topic: "konu",
  score: "puan",
  maxScore: "en yüksek puan",
  date: "tarih",
};

export default function StudentResultsPage({ params }: Params) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StudentResults params={params} />
    </Suspense>
  );
}

async function StudentResults({ params }: Pick<Params, "params">) {
  const { id, ogrenciId } = await params;
  const data = await getStudentAssessmentProfile(id, ogrenciId);
  const back = `/ogretmen/siniflar/${data.classroom.id}/olcme`;
  const archived = Boolean(data.classroom.archivedAt);

  return (
    <div className="grid gap-6">
      <Link href={back} className="text-sm text-muted-foreground hover:underline">
        ← Ölçme sonuçları
      </Link>
      <PageHeader title={data.student.name} description={`${data.classroom.name} · kayıtlı ölçme sonuçları`} />
      <Alert>
        <InfoIcon />
        <AlertDescription>
          Her satır bir ölçmedeki sonuçtur; öğrencinin kalıcı düzeyini göstermez. Düzeltmeler önceki değerleri ve
          gerekçeyle birlikte kaydın geçmişinde tutulur (denetim kaydına puan yazılmaz).
        </AlertDescription>
      </Alert>

      {data.suggestions.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Ek destek faydalı olabilecek konular</CardTitle>
            <CardDescription>Sabit bir kurala göre (yapay zekâ değil); dayandığı sonuçlar aşağıdaki tablolarda.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-1 text-sm" data-testid="student-suggestions">
              {data.suggestions.map((s) => (
                <li key={`${s.subject}|${s.topic}`}>
                  <strong>
                    {SUBJECT_LABELS[s.subject as Subject] ?? s.subject} · {s.topic}
                  </strong>
                  : {s.reason}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {data.topics.length === 0 && <p className="text-sm text-muted-foreground">Bu öğrencinin kayıtlı sonucu yok.</p>}
      {data.topics.map((topic) => (
        <Card key={`${topic.subject}|${topic.topic}`}>
          <CardHeader>
            <CardTitle>
              {SUBJECT_LABELS[topic.subject as Subject] ?? topic.subject} · {topic.topic}
            </CardTitle>
            <CardDescription>{topic.records.length} sonuç, eskiden yeniye.</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table data-testid="student-results">
              <TableHeader>
                <TableRow>
                  <TableHead>Tarih</TableHead>
                  <TableHead>Ölçme</TableHead>
                  <TableHead className="text-right">Puan</TableHead>
                  <TableHead>Yüzde</TableHead>
                  <TableHead>Kayıt</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {topic.records.map((r) => (
                  <TableRow key={r.id} className="align-top">
                    <TableCell>{formatDate(r.date)}</TableCell>
                    <TableCell className="min-w-48">
                      {r.title}
                      {r.corrections.length > 0 && (
                        <details className="mt-1 text-xs text-muted-foreground">
                          <summary className="cursor-pointer">Düzeltme geçmişi ({r.corrections.length})</summary>
                          <ul className="mt-1 grid gap-1">
                            {r.corrections.map((c) => (
                              <li key={c.createdAt.toISOString()}>
                                {formatDateTime(c.createdAt)}:{" "}
                                {Object.entries(c.changes)
                                  .map(([field, change]) => `${FIELD_LABELS[field] ?? field} ${change.from} → ${change.to}`)
                                  .join("; ")}{" "}
                                — {c.reason}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {r.score.toLocaleString("tr-TR")}/{r.maxScore.toLocaleString("tr-TR")}
                    </TableCell>
                    <TableCell>
                      <PercentBar percent={percentOf(r.score, r.maxScore)} />
                    </TableCell>
                    <TableCell className="grid gap-2">
                      <span className="flex flex-wrap gap-1">
                        {r.fromImport && <Badge variant="outline">Aktarım</Badge>}
                        {r.revision > 1 && <Badge variant="secondary">Düzeltildi</Badge>}
                      </span>
                      {!archived && (
                        <>
                          <details>
                            <summary className="cursor-pointer text-xs underline underline-offset-2">Düzelt</summary>
                            <div className="mt-2 min-w-72">
                              <CorrectionForm
                                recordId={r.id}
                                current={{
                                  title: r.title,
                                  topic: r.topic,
                                  score: String(r.score),
                                  maxScore: String(r.maxScore),
                                  date: r.date,
                                }}
                              />
                            </div>
                          </details>
                          <ActionButton
                            action={deleteAssessmentAction}
                            fields={{ recordId: r.id }}
                            variant="ghost"
                            size="xs"
                            confirm={{
                              title: "Sonuç silinsin mi?",
                              description: `${r.title} (${formatDate(r.date)}) sonucu ve düzeltme geçmişi silinir. Geri alınamaz.`,
                              confirmLabel: "Sil",
                            }}
                          >
                            Sil
                          </ActionButton>
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ))}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <SparklesIcon className="size-4" aria-hidden />
            Robota gidecek öğrenme bağlamı
          </CardTitle>
          <CardDescription>
            Kişiselleştirmesi açık her ödev için, bu öğrenci o ödevde yazdığında personaya eklenecek metin ve dayandığı
            sonuçlar. Etkili olması için sınıfın kişiselleştirme ayarı da açık olmalı
            {data.personalizationGate ? "" : " (bu ortamda platform düzeyinde kapalı)"}.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm">
          {data.contexts.length === 0 && <p className="text-muted-foreground">Kişiselleştirmesi açık ödev yok.</p>}
          {data.contexts.map((c) => (
            <div key={c.assignment.id} className="grid gap-2 rounded-lg border p-3" data-testid="student-context">
              <strong>{c.assignment.title}</strong>
              {c.context ? (
                <>
                  <pre className="whitespace-pre-wrap rounded-md bg-muted p-2 font-sans text-xs">{c.context}</pre>
                  <p className="text-xs text-muted-foreground">
                    Dayandığı sonuçlar: {c.evidence.map((e) => `${e.title} (${formatDate(e.date)})`).join(", ")}
                  </p>
                </>
              ) : (
                <p className="text-muted-foreground">Bu ödevin ders ve konusunda sonuç yok; robota bağlam gönderilmez.</p>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
