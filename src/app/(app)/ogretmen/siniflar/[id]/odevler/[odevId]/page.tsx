import { PencilIcon, SparklesIcon, TriangleAlertIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/action-button";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { AssignmentStatusBadge } from "@/components/assignment-status";
import { NativeSelect } from "@/components/forms/native-select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ASSIGNMENT_FIELD_LABELS, helpSummary } from "@/lib/assignment";
import { formatDate, formatDateTime } from "@/lib/format";
import { ANSWER_POLICY_LABELS, RESPONSE_LENGTH_LABELS, SUBJECT_LABELS, type Subject } from "@/lib/persona";
import { publishAssignmentAction, setAssignmentArchivedAction } from "@/server/actions/assignments";
import { assessmentsEnabled } from "@/server/assessments/config";
import { studentImagesEnabled } from "@/server/images/config";
import { getPersonalizationPreview } from "@/server/queries/assessments";
import { getTeacherAssignment } from "@/server/queries/assignments";

export const metadata: Metadata = { title: "Ödev" };

function describeEvent(action: string, details: Record<string, unknown>): string {
  switch (action) {
    case "assignment.create":
      return "Oluşturuldu";
    case "assignment.update": {
      const fields = Array.isArray(details.fields) ? (details.fields as string[]) : [];
      const labels = fields.map((f) => ASSIGNMENT_FIELD_LABELS[f as keyof typeof ASSIGNMENT_FIELD_LABELS] ?? f);
      return `Düzenlendi (revizyon ${String(details.revision ?? "?")}): ${labels.join(", ")}`;
    }
    case "assignment.publish":
      return "Yayımlandı";
    case "assignment.archive":
      return "Arşivlendi";
    case "assignment.restore":
      return "Arşivden çıkarıldı";
    default:
      return action;
  }
}

export default function AssignmentPage({ params, searchParams }: PageProps<"/ogretmen/siniflar/[id]/odevler/[odevId]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AssignmentDetail params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function AssignmentDetail({ params, searchParams }: PageProps<"/ogretmen/siniflar/[id]/odevler/[odevId]">) {
  const { id, odevId } = await params;
  const { ogrenci } = await searchParams;
  const data = await getTeacherAssignment(id, odevId);
  const { assignment: a, classroom, status, effective } = data;
  const base = `/ogretmen/siniflar/${classroom.id}/odevler/${a.id}`;
  const fields = { assignmentId: a.id };
  const archived = status === "archived";
  const personalization = assessmentsEnabled()
    ? await getPersonalizationPreview(classroom.id, a, typeof ogrenci === "string" ? ogrenci : undefined)
    : null;

  return (
    <div className="grid gap-6">
      <Link href={`/ogretmen/siniflar/${classroom.id}`} className="text-sm text-muted-foreground hover:underline">
        ← {classroom.name}
      </Link>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {a.title}
            <AssignmentStatusBadge status={status} />
          </span>
        }
        description={`${SUBJECT_LABELS[a.subject as Subject] ?? a.subject} · ${a.gradeLevel}. sınıf${a.topic ? ` · ${a.topic}` : ""}${a.dueAt ? ` · Teslim: ${formatDateTime(a.dueAt)}` : ""}`}
        actions={
          <>
            {!archived && (
              <Link href={`${base}/duzenle`} className={buttonVariants({ variant: "outline" })}>
                <PencilIcon aria-hidden />
                Düzenle
              </Link>
            )}
            <Link href={`${base}/onizle`} className={buttonVariants({ variant: "outline" })}>
              Öğrenci gibi önizle
            </Link>
            {status === "draft" && !classroom.archivedAt && (
              <ActionButton
                action={publishAssignmentAction}
                fields={fields}
                confirm={{
                  title: "Ödev yayımlansın mı?",
                  description: "Sınıftaki öğrenciler ödevi ve atanmış personayı görür.",
                  confirmLabel: "Yayımla",
                }}
              >
                Yayımla
              </ActionButton>
            )}
            {archived ? (
              <ActionButton action={setAssignmentArchivedAction} fields={{ ...fields, archived: "false" }} variant="outline">
                Arşivden çıkar
              </ActionButton>
            ) : (
              <ActionButton
                action={setAssignmentArchivedAction}
                fields={{ ...fields, archived: "true" }}
                variant="outline"
                confirm={{
                  title: "Ödev arşivlensin mi?",
                  description: "Öğrenciler ödevi artık görmez ve robotla bu ödev için konuşamaz. Konuşma kayıtları silinmez.",
                  confirmLabel: "Arşivle",
                }}
              >
                Arşivle
              </ActionButton>
            )}
          </>
        }
      />

      {status === "published" && !classroom.aiEnabled && (
        <Alert>
          <TriangleAlertIcon />
          <AlertDescription>
            Sınıfın web robotu kapalı: öğrenciler ödevi görür ama robotla konuşamaz. Sınıf sayfasından açabilirsiniz.
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Ödev</CardTitle>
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
          <CardTitle>Persona ve yardım kuralları</CardTitle>
          <CardDescription>
            Bu ödev şu sürüme bağlı; personanın yeni sürümleri ödevi değiştirmez.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm">
          <p data-testid="assignment-persona">
            <Link href={`/ogretmen/personalar/${data.personaId}`} className="font-medium underline underline-offset-2">
              {data.persona.character.name}
            </Link>{" "}
            · sürüm {data.personaVersionNumber}
            {data.personaArchivedAt && <span className="text-muted-foreground"> (persona arşivlenmiş; bu sürüm çalışmaya devam eder)</span>}
          </p>
          {data.newerPersonaVersion && !archived && (
            <p className="text-muted-foreground">
              Bu personanın daha yeni bir sürümü var (sürüm {data.newerPersonaVersion}). Kullanmak için ödevi düzenleyip
              seçin; öğrencilerin bir sonraki mesajı yeni ayarlarla yeni bir konuşma başlatır.
            </p>
          )}
          <dl className="grid grid-cols-[minmax(10rem,auto)_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">İpucu sınırı</dt>
            <dd>
              {effective.hintLimit}
              {a.policy.hintLimit !== null && " (ödev için ayarlandı)"}
            </dd>
            <dt className="text-muted-foreground">Cevap politikası</dt>
            <dd>
              {ANSWER_POLICY_LABELS[effective.answerPolicy]}
              {a.policy.answerPolicy !== null && " (ödev için ayarlandı)"}
            </dd>
            <dt className="text-muted-foreground">Yanıt uzunluğu</dt>
            <dd>
              {RESPONSE_LENGTH_LABELS[effective.responseLength]}
              {a.policy.responseLength !== null && " (ödev için ayarlandı)"}
            </dd>
            <dt className="text-muted-foreground">Fotoğraf gönderme</dt>
            <dd data-testid="assignment-images">
              {a.imagesEnabled ? "Açık: öğrenciler mesajlarına bir fotoğraf ekleyebilir" : "Kapalı"}
              {a.imagesEnabled && !studentImagesEnabled() && " (bu ortamda fotoğraf yükleme henüz açılmadı)"}
            </dd>
          </dl>
          <p className="text-muted-foreground">Öğrencilere gösterilen: “{helpSummary(effective)}”</p>
          <p className="text-xs text-muted-foreground">
            Bu kurallar yapay zekâya talimat olarak verilir; sunucu ipucu sayısını ve cevap verilip verilmediğini
            denetleyemez.
          </p>
        </CardContent>
      </Card>

      {personalization && (
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              <SparklesIcon className="size-4" aria-hidden />
              Ölçme sonuçlarıyla kişiselleştirme
            </CardTitle>
            <CardDescription data-testid="assignment-personalization">
              {a.personalization === "off"
                ? "Kapalı: robot bu ödevde ölçme sonucu almaz."
                : personalization.gate && personalization.classEnabled
                  ? "Açık: her öğrencinin bu ödevin ders ve konusundaki en fazla 5 son sonucu, konu, tarih ve sonuç aralığı olarak personaya eklenir. Önizleme sohbetinde uygulanmaz."
                  : `Ödevde açık ama etkili değil: ${personalization.gate ? "sınıfın kişiselleştirme ayarı kapalı" : "platform düzeyinde kapalı"}.`}
            </CardDescription>
          </CardHeader>
          {a.personalization === "topic" && (
            <CardContent className="grid gap-3 text-sm">
              <form className="flex flex-wrap items-end gap-2" method="get">
                {/* Wrapping label (no id): an earlier copy of this page may stay mounted, hidden. */}
                <label className="grid gap-1.5 text-sm font-medium">
                  Bir öğrenci için neyin gönderileceğini görün
                  <NativeSelect name="ogrenci" defaultValue={personalization.student?.id ?? ""} className="min-w-56 font-normal">
                    <option value="">Öğrenci seçin</option>
                    {personalization.students.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
                <Button type="submit" variant="outline" size="sm">
                  Göster
                </Button>
              </form>
              {personalization.student && personalization.preview && (
                <div className="grid gap-2 rounded-lg border p-3" data-testid="personalization-preview">
                  <strong>{personalization.student.name}</strong>
                  {personalization.preview.context ? (
                    <>
                      <p className="text-xs text-muted-foreground">Personaya eklenecek metin (ad ve puan içermez):</p>
                      <pre className="whitespace-pre-wrap rounded-md bg-muted p-2 font-sans text-xs">{personalization.preview.context}</pre>
                      <p className="text-xs text-muted-foreground">Neden: bu sonuçlar ödevin dersi ve konusuyla eşleşiyor.</p>
                      <ul className="grid gap-1 text-xs">
                        {personalization.preview.evidence.map((e) => (
                          <li key={e.id}>
                            {formatDate(e.date)} · {e.title} · {e.topic} · {e.score.toLocaleString("tr-TR")}/
                            {e.maxScore.toLocaleString("tr-TR")}
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : (
                    <p className="text-muted-foreground">Bu öğrencinin eşleşen sonucu yok; robota bağlam gönderilmez.</p>
                  )}
                </div>
              )}
            </CardContent>
          )}
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Değişiklik kaydı</CardTitle>
          <CardDescription>
            Revizyon {a.revision} · Bu ödevde {data.sessionCount} öğrenci konuşması başladı. Her konuşma, başladığı
            revizyonu ve persona sürümünü saklar.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="grid gap-2 text-sm" data-testid="assignment-audit">
            {data.events.map((event) => (
              <li key={event.id} className="flex flex-wrap justify-between gap-2 border-b pb-2 last:border-0">
                <span>{describeEvent(event.action, event.details)}</span>
                <span className="text-xs text-muted-foreground">{formatDateTime(event.createdAt)}</span>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}
