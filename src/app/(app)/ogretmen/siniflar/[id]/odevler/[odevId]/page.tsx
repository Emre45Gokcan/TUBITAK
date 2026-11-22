import { BookOpenIcon, BotIcon, PencilIcon, SparklesIcon, TriangleAlertIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/action-button";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { AssignmentStatusBadge } from "@/components/assignment-status";
import { NativeSelect } from "@/components/forms/native-select";
import { AssignmentAgentForm, DecisionReviewForm, DraftRecommendationsForm, ResolveRecommendationForm } from "@/components/agent/forms";
import { AssignmentSourcesForm } from "@/components/resources/forms";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ASSIGNMENT_FIELD_LABELS, helpSummary } from "@/lib/assignment";
import { formatDate, formatDateTime } from "@/lib/format";
import { QUIZ_STATUS_LABELS } from "@/lib/quiz";
import { RETRIEVAL_RULE, SOURCES_MODE_LABELS, sourceLocation } from "@/lib/resources";
import { ANSWER_POLICY_LABELS, RESPONSE_LENGTH_LABELS, SUBJECT_LABELS, type Subject } from "@/lib/persona";
import { disableAssignmentAgentAction } from "@/server/actions/agent";
import { publishAssignmentAction, setAssignmentArchivedAction } from "@/server/actions/assignments";
import { assessmentsEnabled } from "@/server/assessments/config";
import { studentImagesEnabled } from "@/server/images/config";
import { getPersonalizationPreview } from "@/server/queries/assessments";
import { getTeacherAssignment } from "@/server/queries/assignments";
import { getAssignmentAgent } from "@/server/queries/agent";
import { listAssignmentQuizzes } from "@/server/queries/quizzes";
import { getAssignmentSources } from "@/server/queries/resources";

export const metadata: Metadata = { title: "Ödev" };

const HISTORY_LABELS: Record<string, string> = {
  ...ASSIGNMENT_FIELD_LABELS,
  sourcesMode: "Kaynak kullanımı",
  resources: "Seçili kaynaklar",
  agentConfig: "Ajan ayarları",
  agentEnabled: "Ajan açık/kapalı",
};

function describeEvent(action: string, details: Record<string, unknown>): string {
  switch (action) {
    case "assignment.create":
      return "Oluşturuldu";
    case "assignment.update": {
      const fields = Array.isArray(details.fields) ? (details.fields as string[]) : [];
      const labels = fields.map((f) => HISTORY_LABELS[f] ?? f);
      return `Düzenlendi (revizyon ${String(details.revision ?? "?")}): ${labels.join(", ")}`;
    }
    case "assignment.publish":
      return "Yayımlandı";
    case "assignment.archive":
      return "Arşivlendi";
    case "assignment.agent_disabled":
      return "Ajan hemen kapatıldı";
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
  const { ogrenci, kaynakAra } = await searchParams;
  const data = await getTeacherAssignment(id, odevId);
  const sources = await getAssignmentSources(id, odevId, typeof kaynakAra === "string" ? kaynakAra : undefined);
  const quizzes = await listAssignmentQuizzes(odevId, "teacher");
  const agent = await getAssignmentAgent(id, odevId);
  const { assignment: a, classroom, status, effective } = data;
  const base = `/ogretmen/siniflar/${classroom.id}/odevler/${a.id}`;
  const fields = { assignmentId: a.id };
  const archived = status === "archived";
  const personalization = await assessmentsEnabled()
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
              {a.imagesEnabled && !(await studentImagesEnabled()) && " (bu ortamda fotoğraf yükleme henüz açılmadı)"}
            </dd>
          </dl>
          <p className="text-muted-foreground">Öğrencilere gösterilen: “{helpSummary(effective)}”</p>
          <p className="text-xs text-muted-foreground">
            Bu kurallar yapay zekâya talimat olarak verilir; sunucu ipucu sayısını ve cevap verilip verilmediğini
            denetleyemez.
          </p>
        </CardContent>
      </Card>

      <Card id="kaynaklar">
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <BookOpenIcon className="size-4" aria-hidden />
            Ders kaynakları
          </CardTitle>
          <CardDescription data-testid="assignment-sources-status">
            {a.sourcesMode === "off"
              ? "Kapalı: robot bu ödevde yüklediğiniz materyalleri kullanmaz."
              : sources.gates.enabled
                ? `${SOURCES_MODE_LABELS[a.sourcesMode]}: ${sources.selectedIds.length} kaynak seçili. ${RETRIEVAL_RULE}`
                : "Ödevde açık ama etkili değil: ders kaynakları bu ortamda henüz kullanıma açılmadı."}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm">
          {!archived && (
            <AssignmentSourcesForm
              key={`${a.revision}-${sources.selectedIds.join(",")}`}
              assignmentId={a.id}
              revision={a.revision}
              mode={a.sourcesMode}
              resources={sources.resources}
              selectedIds={sources.selectedIds}
            />
          )}
          <p className="text-xs text-muted-foreground">
            Kaynak bulma işini sunucu yapar ve yalnızca bu ödevde seçili, arşivlenmemiş kaynaklara bakar. “Öncelik ver” ve
            “Yalnızca kaynaklara dayan” seçenekleri yapay zekâya talimat olarak verilir; uyulacağı garanti edilemez. Robotun
            gösterdiği kaynaklar ise sunucuda doğrulanır: yalnızca o mesaj için bulunmuş parçalar gösterilebilir.{" "}
            <Link href={`/ogretmen/siniflar/${classroom.id}/kaynaklar`} className="underline underline-offset-2">
              Kaynakları yönet
            </Link>
          </p>
          {a.sourcesMode !== "off" && (
            <div className="grid gap-2 rounded-lg border p-3">
              <form method="get" action={`#kaynaklar`} className="flex flex-wrap items-end gap-2">
                {/* Wrapping label (no id): an earlier copy of this page may stay mounted, hidden. */}
                <label className="grid flex-1 gap-1.5 text-sm font-medium">
                  Arama denemesi: bir öğrenci sorusu yazın, sunucunun hangi parçaları seçeceğini görün (yapay zekâ çağrılmaz)
                  <Input name="kaynakAra" defaultValue={sources.test?.question ?? ""} maxLength={300} className="font-normal" />
                </label>
                <Button type="submit" variant="outline" size="sm">
                  Dene
                </Button>
              </form>
              {sources.test && (
                <div className="grid gap-2" data-testid="source-search-test">
                  <p className="text-xs text-muted-foreground">
                    Anlamlı kelimeler: {sources.test.terms.length ? sources.test.terms.join(", ") : "yok"} · bir parçanın seçilmesi için en
                    az {sources.test.needed} eşleşme gerekir.
                  </p>
                  {sources.test.results.length === 0 ? (
                    <p>Eşleşen parça yok: robota kaynak verilmez ve yanıtta kaynak gösterilmez.</p>
                  ) : (
                    <ol className="grid gap-2">
                      {sources.test.results.map((result, index) => {
                        const where = sourceLocation(result);
                        return (
                          <li key={index} className={result.selected ? "" : "text-muted-foreground"}>
                            <strong>{result.selected ? "Gönderilir" : "Gönderilmez"}</strong> · {result.title}
                            {where ? ` · ${where}` : ""} · {result.matched} kelime eşleşti
                            <q className="mt-0.5 block text-xs">{result.excerpt}</q>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Mini değerlendirmeler</CardTitle>
          <CardDescription>
            Bu ödevle ilgili öğrenmeyi ölçen kısa değerlendirmeler (robotla sohbetten ayrı bir kanıt).
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2 text-sm" data-testid="assignment-quizzes">
          {quizzes.length === 0 ? (
            <p className="text-muted-foreground">Bu ödeve bağlı mini değerlendirme yok.</p>
          ) : (
            <ul className="grid gap-1">
              {quizzes.map((quiz) => (
                <li key={quiz.id}>
                  <Link href={`/ogretmen/siniflar/${classroom.id}/degerlendirmeler/${quiz.id}`} className="underline underline-offset-2">
                    {quiz.title}
                  </Link>{" "}
                  <span className="text-muted-foreground">· {QUIZ_STATUS_LABELS[quiz.status]}</span>
                </li>
              ))}
            </ul>
          )}
          <div>
            <Link href={`/ogretmen/siniflar/${classroom.id}/degerlendirmeler`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Mini değerlendirme oluştur
            </Link>
          </div>
        </CardContent>
      </Card>

      <Card id="ajan" data-testid="assignment-agent">
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <BotIcon className="size-4" aria-hidden />
            Öğretmen denetimli ajan
            <Badge variant={agent.active ? "outline" : "secondary"} data-testid="agent-status">
              {agent.active ? "Açık" : "Kapalı"}
            </Badge>
          </CardTitle>
          <CardDescription>
            Ajan her mesajda, izin verdiğiniz salt okunur araçlarla nasıl yardım edileceğine karar verir ve bir öğretim
            stratejisi seçer; yanıtı yine bu ödevin personası, yardım kuralları ve platform kurallarıyla yazılır. Not
            değiştiremez, ödev ya da değerlendirme yayımlayamaz, değerlendirme gönderemez, öğrenci profilini değiştiremez.
            Her oturum için izin verdiğiniz stratejilerden kısa bir destek planı yapar (ör. önkoşul tekrarı → açıklama →
            yönlendirici ipucu → mini değerlendirme önerisi) ve öğrencinin sonraki mesajına göre kurallarla uyarlar; bir yanıtı
            öğrenildiğinin kanıtı saymaz, kalıcı seviye ya da etiket tutmaz. Sınırlar: mesaj başına en fazla 4 araç adımı, 12
            saniye, karar başına token ve maliyet sınırı, günlük bütçe. Bir sorun olursa sabit persona yanıt verir.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm">
          <ul className="grid gap-1" data-testid="agent-switches">
            <li>Platform: {agent.platform.enabled ? "açık" : "kapalı (yönetici)"}</li>
            <li>Sınıf: {agent.classroomEnabled ? "açık" : "kapalı (kontrol merkezinden açabilirsiniz)"}</li>
            <li>Bu ödev: {agent.assignment.config === null ? "henüz yapılandırılmadı" : agent.assignment.enabled ? "açık" : "kapalı"}</li>
          </ul>
          {agent.assignment.enabled && (
            <div>
              <ActionButton
                action={disableAssignmentAgentAction}
                fields={{ assignmentId: a.id }}
                variant="destructive"
                confirm={{ title: "Ajan hemen kapatılsın mı?", description: "Bu ödevdeki sonraki mesajlar sabit personayla yanıtlanır. Ayarlarınız saklanır.", confirmLabel: "Ajanı kapat" }}
              >
                Ajanı hemen kapat
              </ActionButton>
            </div>
          )}
          {!agent.assignment.archived && (
            <AssignmentAgentForm
              key={`${agent.assignment.revision}-${String(agent.assignment.enabled)}`}
              assignmentId={a.id}
              revision={agent.assignment.revision}
              enabled={agent.assignment.enabled}
              config={agent.assignment.config}
              toolOptions={agent.toolOptions}
              strategyOptions={agent.strategyOptions}
            />
          )}
          <div className="grid gap-2">
            <h3 className="font-medium">
              Son kararlar (son 30 günde {agent.totals.adapted} uyarlama, {agent.totals.fallback} sabit personaya dönüş)
            </h3>
            {agent.decisions.length === 0 ? (
              <p className="text-muted-foreground">Henüz karar yok.</p>
            ) : (
              <ol className="grid gap-2" data-testid="agent-decisions">
                {agent.decisions.map((d) => (
                  <li key={d.id} className="grid gap-1 rounded-lg border p-2" data-testid="agent-decision">
                    <span className="text-xs text-muted-foreground">
                      {formatDateTime(d.createdAt)} · {d.studentName} · {d.outcome === "adapted" ? "uyarlandı" : "sabit persona"}
                    </span>
                    <span>{d.explanation}</span>
                    {d.reviewExplanation && (
                      <span className="text-xs font-medium" data-testid="agent-decision-review">
                        {d.reviewExplanation}
                      </span>
                    )}
                    <details className="text-xs">
                      <summary className="cursor-pointer text-muted-foreground">{d.review ? "Değerlendirmeyi değiştir" : "Değerlendir"}</summary>
                      <div className="mt-2">
                        <DecisionReviewForm decisionId={d.id} current={d.review} strategies={agent.correctionStrategies} />
                      </div>
                    </details>
                  </li>
                ))}
              </ol>
            )}
            <p className="text-xs text-muted-foreground">
              Kararlar yalnızca kodlar, sayılar ve sunucu özetlerinden oluşur (öğrencinin mesajı yazılmaz); konuşmayla birlikte
              saklama süresi dolunca ya da silme talebiyle silinir. Değerlendirmeniz yalnızca o oturumu etkiler: reddetmek
              ajanı o oturumda durdurur, düzeltmek o oturumdaki sıradaki desteği belirler. Ayarlarınız, genel kurallar ve
              modeller değişmez; hiçbir şey geri bildirimle yeniden eğitilmez.
            </p>
          </div>
          <div className="grid gap-2" data-testid="agent-recommendations">
            <h3 className="font-medium">Taslak öneriler</h3>
            <p className="text-xs text-muted-foreground">
              Son 30 günün karar sayılarından, en az 5 öğrencilik gruplar için hazırlanır (isim ve bireysel sonuç yok). Ajan
              ödevleri, notları ya da sonuçları hiçbir zaman değiştirmez; öneriler yalnızca sizin okumanız içindir.
            </p>
            {agent.recommendations.length > 0 && (
              <ul className="grid gap-2">
                {agent.recommendations.map((r) => (
                  <li key={r.id} className="grid gap-1 rounded-lg border p-2" data-testid="agent-recommendation">
                    <span className="text-xs text-muted-foreground">
                      {formatDateTime(r.createdAt)} · {r.status === "draft" ? "taslak" : r.status === "acknowledged" ? "okundu" : "kapatıldı"}
                    </span>
                    <span>{r.text}</span>
                    {r.status === "draft" && <ResolveRecommendationForm recommendationId={r.id} />}
                  </li>
                ))}
              </ul>
            )}
            <DraftRecommendationsForm assignmentId={a.id} />
          </div>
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
