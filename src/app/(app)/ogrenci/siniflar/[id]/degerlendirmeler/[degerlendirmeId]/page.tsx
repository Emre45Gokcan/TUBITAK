import { CircleCheckIcon, InfoIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { TakeQuizForm } from "@/components/quizzes/forms";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { QUIZ_ITEM_TYPE_LABELS, formatScore } from "@/lib/quiz";
import { getStudentQuiz } from "@/server/queries/quizzes";

export const metadata: Metadata = { title: "Mini değerlendirme" };

type Params = PageProps<"/ogrenci/siniflar/[id]/degerlendirmeler/[degerlendirmeId]">;

export default function StudentQuizPage({ params, searchParams }: Params) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StudentQuiz params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function StudentQuiz({ params, searchParams }: Params) {
  const { id, degerlendirmeId } = await params;
  const { gonderildi } = await searchParams;
  const data = await getStudentQuiz(id, degerlendirmeId);

  return (
    <div className="grid gap-6">
      <Link href={`/ogrenci/siniflar/${data.classroom.id}/degerlendirmeler`} className="text-sm text-muted-foreground hover:underline">
        ← Mini değerlendirmeler
      </Link>
      <PageHeader
        title={data.title}
        description={`${data.remaining} deneme hakkın kaldı (toplam ${data.settings.maxAttempts}).`}
      />
      {gonderildi === "1" && (
        <Alert data-testid="quiz-submitted">
          <CircleCheckIcon />
          <AlertDescription>Yanıtların gönderildi.</AlertDescription>
        </Alert>
      )}
      <Alert>
        <InfoIcon />
        <AlertDescription>
          Bu bir not değil, öğrenmeni görmeye yarayan kısa bir değerlendirme. Çoktan seçmeli sorular otomatik puanlanır;
          yazılı yanıtlarını öğretmenin okuyup puanlar (öğretmenin yapay zekâdan öneri alabilir, ama son puanı kendisi
          verir). Sonuçlar resmî notlarına aktarılmaz ve {data.settings.releaseMode === "manual" ? "öğretmenin paylaştığında" : "puanlandığında"} görünür.
          Yanıtlarına kişisel bilgi yazma.
        </AlertDescription>
      </Alert>

      {data.view && (
        <Card>
          <CardHeader>
            <CardTitle>Yanıtla</CardTitle>
            <CardDescription>Öğrenme hedefi: {data.view.learningObjective}</CardDescription>
          </CardHeader>
          <CardContent>
            <TakeQuizForm quizId={data.quizId} versionId={data.versionId} items={data.view.items} />
          </CardContent>
        </Card>
      )}

      {data.attempts.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Denemelerin</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4">
            {data.attempts.map((a) => (
              <section key={a.attemptNumber} className="grid gap-2 rounded-lg border p-3 text-sm" data-testid={`my-attempt-${a.attemptNumber}`}>
                <h3 className="font-medium">
                  {a.attemptNumber}. deneme · {formatDateTime(a.submittedAt)}
                </h3>
                {a.score ? (
                  <p data-testid="my-score">
                    Puan: <strong>{formatScore(a.score.finalScore)}</strong> / {formatScore(a.score.maxScore)}
                  </p>
                ) : (
                  <p className="text-muted-foreground" data-testid="my-score-pending">
                    {a.awaitingReview ? "Öğretmenin yanıtlarını inceliyor." : "Sonuçlar öğretmenin paylaşınca görünecek."}
                  </p>
                )}
                {a.feedback && <p data-testid="my-feedback">Öğretmenin geri bildirimi: {a.feedback}</p>}
                {a.items && (
                  <ol className="grid gap-2">
                    {a.items.map((item, index) => (
                      <li key={item.id} className="grid gap-1 border-t pt-2">
                        <span className="text-xs text-muted-foreground">
                          {index + 1}. {QUIZ_ITEM_TYPE_LABELS[item.type]}
                          {item.score !== null ? ` · ${formatScore(item.score)} / ${formatScore(item.maxScore)} puan` : ""}
                        </span>
                        <span className="whitespace-pre-line">{item.prompt}</span>
                        <span>
                          Yanıtın: <span className="whitespace-pre-line">{item.answer || "(boş)"}</span>
                        </span>
                        {item.key && (
                          <span data-testid="answer-key">
                            Doğru cevap: {item.key.correctOption}
                            {item.key.explanation ? ` · ${item.key.explanation}` : ""}
                          </span>
                        )}
                        {item.feedback && <span>Öğretmenin notu: {item.feedback}</span>}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            ))}
          </CardContent>
        </Card>
      )}
      {!data.view && data.remaining === 0 && <p className="text-sm text-muted-foreground">Bu değerlendirme için deneme hakkın kalmadı.</p>}
    </div>
  );
}
