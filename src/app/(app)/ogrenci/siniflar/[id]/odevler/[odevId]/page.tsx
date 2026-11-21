import { BookOpenIcon, BotIcon, LifeBuoyIcon, ShieldCheckIcon, SparklesIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CompanionChat } from "@/components/companion/companion-chat";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { helpSummary } from "@/lib/assignment";
import { formatDateTime } from "@/lib/format";
import { SUBJECT_LABELS, type Subject } from "@/lib/persona";
import { getStudentAssignment } from "@/server/queries/assignments";
import { listAssignmentQuizzes } from "@/server/queries/quizzes";

export const metadata: Metadata = { title: "Ödev" };

export default function StudentAssignmentPage({ params }: PageProps<"/ogrenci/siniflar/[id]/odevler/[odevId]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StudentAssignment params={params} />
    </Suspense>
  );
}

async function StudentAssignment({ params }: Pick<PageProps<"/ogrenci/siniflar/[id]/odevler/[odevId]">, "params">) {
  const { id, odevId } = await params;
  const a = await getStudentAssignment(id, odevId);
  const quizzes = await listAssignmentQuizzes(a.id, "student");

  return (
    <div className="grid gap-6">
      <Link href={`/ogrenci/siniflar/${a.classroom.id}`} className="text-sm text-muted-foreground hover:underline">
        ← {a.classroom.name}
      </Link>
      <PageHeader
        title={a.title}
        description={`${SUBJECT_LABELS[a.subject as Subject] ?? a.subject} · ${a.gradeLevel}. sınıf${a.topic ? ` · ${a.topic}` : ""} · Öğretmen: ${a.teacherName}`}
      />

      <Card>
        <CardHeader>
          <CardTitle>Ödev</CardTitle>
          {a.dueAt && (
            <CardDescription>
              Teslim: {formatDateTime(a.dueAt)}
              {a.overdue && " (teslim tarihi geçti)"}
            </CardDescription>
          )}
        </CardHeader>
        <CardContent className="grid gap-3 text-sm">
          <p className="whitespace-pre-line">{a.instructions}</p>
          <p>
            <span className="text-muted-foreground">Öğrenme hedefi: </span>
            {a.learningObjective}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <LifeBuoyIcon className="size-4" aria-hidden />
            Yardımcın: {a.persona.name}
          </CardTitle>
          {a.persona.description && <CardDescription>{a.persona.description}</CardDescription>}
        </CardHeader>
        <CardContent className="text-sm" data-testid="help-rules">
          {helpSummary(a.effective)} Ödevi senin yerine yapmaz; kendi çözümünü kurmana yardım eder.
        </CardContent>
      </Card>

      {quizzes.length > 0 && (
        <Card data-testid="assignment-quizzes">
          <CardHeader>
            <CardTitle>Bu ödevin mini değerlendirmeleri</CardTitle>
            <CardDescription>Ne öğrendiğini görmen için kısa değerlendirmeler; robotla sohbetten ayrıdır.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-1 text-sm">
              {quizzes.map((quiz) => (
                <li key={quiz.id}>
                  <Link href={`/ogrenci/siniflar/${a.classroom.id}/degerlendirmeler/${quiz.id}`} className="underline underline-offset-2">
                    {quiz.title}
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {!a.available ? (
        <Card>
          <CardHeader>
            <CardTitle>Robot bu ödev için şu an kapalı</CardTitle>
            <CardDescription>
              {a.chatEnabled
                ? "Öğretmenin sınıfın web robotunu açınca burada robotla çalışabilirsin."
                : "Öğretmenin bu ödevde robotla sohbeti kapattı. Ödevi yine de görebilirsin."}
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <>
          <Alert>
            <ShieldCheckIcon />
            <AlertDescription>
              Bu ödevdeki mesajların{a.imagesAllowed ? ", gönderdiğin fotoğraflar" : ""} ve robotun yanıtları ödevle
              birlikte kaydedilir ve belirli bir süre sonra otomatik silinir. Ses kaydın saklanmaz; yalnızca yazıya
              çevrilir.{" "}
              {a.classroom.transcriptAccess
                ? "Öğretmenin bu sınıftaki konuşmalarını okuyabilir."
                : "Öğretmenin yalnızca sayısal özetleri görür; konuşma metinlerini göremez."}{" "}
              Kişisel bilgilerini paylaşma. Yapay zekâ hata yapabilir; önemli bilgileri öğretmeninle doğrula.
            </AlertDescription>
          </Alert>
          {a.personalizationActive && (
            <Alert data-testid="personalization-notice">
              <SparklesIcon />
              <AlertDescription>
                Öğretmenin bu ödevde, robotun sana daha uygun açıklama yapabilmesi için bu dersteki kayıtlı ölçme
                sonuçlarının kullanılmasına izin verdi. Robota adın ve puanların gönderilmez; yalnızca konu, tarih ve sonuç
                aralığı (ör. %60-79) gider. Bu bir not ya da değerlendirme değildir. Sonuçlarını Verilerim sayfasında
                görebilirsin.
              </AlertDescription>
            </Alert>
          )}
          {a.agentActive && (
            <Alert data-testid="agent-notice">
              <BotIcon />
              <AlertDescription>
                Öğretmenin bu ödevde robotun yardımını uyarlamasına izin verdi. Robot bu sohbet için kısa bir yardım planı yapar
                (ör. önce temel konuyu hatırlatmak, sonra açıklama, ipucu ya da öğretmeninin mini değerlendirmesini önermek) ve
                mesajlarına göre sıradaki yardımı seçer. Bir cevabın, konuyu öğrendiğin anlamına geldiğine karar vermez; sana
                seviye ya da etiket vermez, plan sohbetle birlikte biter. Uyarlanan yanıtlar “Uyarlanmış yardım” ile işaretlenir.
                Notlarını değiştiremez, ödev ya da değerlendirme yayımlayamaz, senin yerine değerlendirme gönderemez. Öğretmenin
                bu kararların özetini görebilir ve düzeltebilir.
              </AlertDescription>
            </Alert>
          )}
          {a.sourcesActive && (
            <Alert data-testid="sources-notice">
              <BookOpenIcon />
              <AlertDescription>
                Robot bu ödevde öğretmeninin seçtiği ders materyallerinden yararlanır ve kullandığı bölümü yanıtın altında
                kısa bir alıntıyla gösterir. Kaynak gösterilmeyen yanıtlar bu materyallere dayanmıyor olabilir; robot da
                yanılabilir, şüphelendiğinde öğretmenine sor.
              </AlertDescription>
            </Alert>
          )}
          <CompanionChat
            mode="student"
            classroomId={a.classroom.id}
            assignmentId={a.id}
            look={a.persona.avatar}
            initialSessionId={a.session?.id ?? null}
            initialMessages={a.session?.messages ?? []}
            imagesAllowed={a.imagesAllowed}
          />
        </>
      )}
    </div>
  );
}
