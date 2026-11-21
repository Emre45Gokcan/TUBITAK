import { InfoIcon, SparklesIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/action-button";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { AttemptReviewForm } from "@/components/quizzes/forms";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { QUIZ_ITEM_TYPE_LABELS, formatScore, itemMaxScore } from "@/lib/quiz";
import { requestScoreSuggestionsAction } from "@/server/actions/quizzes";
import { getAttemptForReview } from "@/server/queries/quizzes";

export const metadata: Metadata = { title: "Gönderimi incele" };

type Params = PageProps<"/ogretmen/siniflar/[id]/degerlendirmeler/[degerlendirmeId]/denemeler/[denemeId]">;

export default function AttemptPage({ params }: Params) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Attempt params={params} />
    </Suspense>
  );
}

async function Attempt({ params }: Pick<Params, "params">) {
  const { id, degerlendirmeId, denemeId } = await params;
  const data = await getAttemptForReview(id, degerlendirmeId, denemeId);
  const { attempt } = data;
  const hasWritten = data.items.some(({ item }) => item.type !== "multiple_choice");

  return (
    <div className="grid gap-6">
      <Link href={`/ogretmen/siniflar/${data.classroom.id}/degerlendirmeler/${data.quiz.id}`} className="text-sm text-muted-foreground hover:underline">
        ← {data.quiz.title}
      </Link>
      <PageHeader
        title={`${data.studentName} · ${attempt.attemptNumber}. deneme`}
        description={`Sürüm ${data.version} · Gönderildi: ${formatDateTime(attempt.submittedAt)} · ${
          attempt.finalScore === null
            ? `Otomatik puan ${formatScore(attempt.autoScore)} / ${formatScore(attempt.maxScore)}; yazılı yanıtlar onayınızı bekliyor`
            : `Puan ${formatScore(attempt.finalScore)} / ${formatScore(attempt.maxScore)}${attempt.reviewedAt ? ` (inceleme: ${formatDateTime(attempt.reviewedAt)})` : ""}`
        }`}
      />
      <Alert>
        <InfoIcon />
        <AlertDescription>
          Yapay zekâ önerileri yalnızca birer öneridir; öğrencinin yeteneğinin nesnel ya da kesin bir ölçüsü değildir ve
          öğrenciye gösterilmez. Her yazılı yanıtın puanını siz girersiniz; öneriyi forma aktarmak yalnızca bir kısayoldur.
          Puanlar resmî ölçme kayıtlarına aktarılmaz.
        </AlertDescription>
      </Alert>

      <Card>
        <CardHeader>
          <CardTitle>Yanıtlar</CardTitle>
          <CardDescription>Cevap anahtarı, ölçütler ve örnek yanıt yalnızca size gösterilir.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {data.items.map(({ item, response }, index) => (
            <section key={item.id} className="grid gap-1.5 rounded-lg border p-3 text-sm" data-testid={`answer-${index + 1}`}>
              <h3 className="font-medium">
                {index + 1}. {QUIZ_ITEM_TYPE_LABELS[item.type]} · {formatScore(itemMaxScore(item))} puan
              </h3>
              <p className="whitespace-pre-line">{item.prompt}</p>
              {item.type === "multiple_choice" ? (
                <p>
                  Öğrencinin seçimi:{" "}
                  <strong>
                    {(response && "choice" in response.answer && item.options.find((o) => o.id === (response.answer as { choice: string | null }).choice)?.text) ||
                      "(boş)"}
                  </strong>{" "}
                  · Doğru cevap: {item.options.find((o) => o.id === item.correctOptionId)?.text}
                </p>
              ) : (
                <>
                  <blockquote className="whitespace-pre-line rounded-md bg-muted p-2" data-testid="student-answer">
                    {(response && "text" in response.answer && response.answer.text) || "(boş)"}
                  </blockquote>
                  <ul className="grid gap-0.5 text-xs text-muted-foreground">
                    {item.criteria.map((c, i) => (
                      <li key={i}>
                        {formatScore(c.points)} puan · {c.description}
                      </li>
                    ))}
                  </ul>
                  {item.modelAnswer && <p className="text-xs text-muted-foreground">Örnek yanıt: {item.modelAnswer}</p>}
                </>
              )}
            </section>
          ))}
        </CardContent>
      </Card>

      {hasWritten && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <SparklesIcon className="size-4" aria-hidden />
              Yapay zekâ önerisi
            </CardTitle>
            <CardDescription>
              {data.gates.ai
                ? "Yazılı yanıtlar (öğrenci adı olmadan), soru ve ölçütlerle birlikte yapay zekâya gönderilir; dönen puan ve geri bildirim yalnızca öneridir."
                : "Yapay zekâ yardımı bu ortamda kapalı; puanları doğrudan girebilirsiniz."}
            </CardDescription>
          </CardHeader>
          {data.gates.ai && (
            <CardContent>
              <ActionButton action={requestScoreSuggestionsAction} fields={{ attemptId: attempt.id }} variant="outline">
                <SparklesIcon aria-hidden />
                Puan önerisi iste
              </ActionButton>
            </CardContent>
          )}
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Puanlama ve geri bildirim</CardTitle>
          <CardDescription>Kaydettiğinizde puanlar onaylanmış olur; daha sonra değiştirebilirsiniz.</CardDescription>
        </CardHeader>
        <CardContent>
          <AttemptReviewForm
            key={`${attempt.reviewedAt?.toISOString() ?? "new"}-${data.items.map(({ response }) => response?.aiSuggestedAt?.toISOString() ?? "").join(",")}`}
            attemptId={attempt.id}
            feedback={attempt.feedback}
            items={data.items
              .filter(({ response }) => response)
              .map(({ item, response }, index) => ({
                responseId: response!.id,
                number: index + 1,
                type: item.type,
                maxScore: response!.maxScore,
                autoScore: response!.autoScore,
                aiScore: response!.aiScore,
                aiFeedback: response!.aiFeedback,
                teacherScore: response!.teacherScore,
                teacherFeedback: response!.teacherFeedback,
              }))}
          />
        </CardContent>
      </Card>
    </div>
  );
}
