import { EyeIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent } from "@/components/ui/card";
import { QUIZ_ITEM_TYPE_LABELS, formatScore } from "@/lib/quiz";
import { getQuizPreview } from "@/server/queries/quizzes";

export const metadata: Metadata = { title: "Önizleme" };

type Params = PageProps<"/ogretmen/siniflar/[id]/degerlendirmeler/[degerlendirmeId]/onizle">;

export default function QuizPreviewPage({ params }: Params) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Preview params={params} />
    </Suspense>
  );
}

/** The current draft exactly as the student view builds it (no keys); nothing can be submitted. */
async function Preview({ params }: Pick<Params, "params">) {
  const { id, degerlendirmeId } = await params;
  const { classroom, quizId, view } = await getQuizPreview(id, degerlendirmeId);
  return (
    <div className="grid gap-6">
      <Link href={`/ogretmen/siniflar/${classroom.id}/degerlendirmeler/${quizId}`} className="text-sm text-muted-foreground hover:underline">
        ← Düzenlemeye dön
      </Link>
      <PageHeader title={view.title} description={`${view.topic} · ${view.items.length} soru · ${formatScore(view.maxScore)} puan`} />
      <Alert>
        <EyeIcon />
        <AlertDescription>
          Öğrenci görünümü (taslak). Öğrencinin tarayıcısına yalnızca bu bilgiler gider: cevap anahtarı, ölçüt puanları ve
          örnek yanıtlar gönderilmez. Önizlemede yanıt gönderilemez ve hiçbir kayıt oluşmaz.
        </AlertDescription>
      </Alert>
      <Card>
        <CardContent className="grid gap-4 pt-4" data-testid="quiz-preview">
          <p className="text-sm text-muted-foreground">Öğrenme hedefi: {view.learningObjective}</p>
          {view.items.map((item, index) => (
            <section key={item.id} className="grid gap-2 rounded-lg border p-3 text-sm">
              <h3 className="font-medium">
                {index + 1}. soru · {QUIZ_ITEM_TYPE_LABELS[item.type]} · {formatScore(item.maxScore)} puan
              </h3>
              <p className="whitespace-pre-line">{item.prompt}</p>
              {item.options && (
                <ul className="grid gap-1">
                  {item.options.map((o) => (
                    <li key={o.id}>○ {o.text}</li>
                  ))}
                </ul>
              )}
              {item.criteria && (
                <ul className="list-disc pl-5 text-xs text-muted-foreground">
                  {item.criteria.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              )}
              {!item.options && <div className="h-16 rounded-md border border-dashed" aria-label="Yanıt alanı" />}
            </section>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
