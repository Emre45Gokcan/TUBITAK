import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { listStudentQuizzes } from "@/server/queries/quizzes";

export const metadata: Metadata = { title: "Mini değerlendirmeler" };

type Params = PageProps<"/ogrenci/siniflar/[id]/degerlendirmeler">;

export default function StudentQuizzesPage({ params }: Params) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StudentQuizzes params={params} />
    </Suspense>
  );
}

async function StudentQuizzes({ params }: Pick<Params, "params">) {
  const { id } = await params;
  const data = await listStudentQuizzes(id);
  return (
    <div className="grid gap-6">
      <Link href={`/ogrenci/siniflar/${data.classroom.id}`} className="text-sm text-muted-foreground hover:underline">
        ← {data.classroom.name}
      </Link>
      <PageHeader
        title="Mini değerlendirmeler"
        description="Öğretmeninin hazırladığı kısa değerlendirmeler. Not değildir; ne öğrendiğini görmen ve öğretmeninin sana yardım edebilmesi içindir."
      />
      {!data.enabled ? (
        <p className="text-sm text-muted-foreground">Mini değerlendirmeler henüz kullanıma açılmadı.</p>
      ) : data.quizzes.length === 0 ? (
        <p className="text-sm text-muted-foreground">Bu sınıfta şu an değerlendirme yok.</p>
      ) : (
        <ul className="grid gap-3" data-testid="student-quiz-list">
          {data.quizzes.map((q) => (
            <li key={q.id}>
              <Card>
                <CardContent className="flex flex-wrap items-center justify-between gap-2 pt-4">
                  <div>
                    <Link href={`/ogrenci/siniflar/${data.classroom.id}/degerlendirmeler/${q.id}`} className="font-medium underline underline-offset-2">
                      {q.title}
                    </Link>
                    <div className="text-xs text-muted-foreground">
                      {q.topic} · {q.items} soru · {q.used}/{q.maxAttempts} deneme kullanıldı
                    </div>
                  </div>
                  <Badge variant={q.open ? "outline" : "secondary"}>{q.open ? "Yanıtlanabilir" : q.used ? "Gönderildi" : "Kapalı"}</Badge>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
