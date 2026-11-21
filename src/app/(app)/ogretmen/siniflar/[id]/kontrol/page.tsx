import { BookOpenIcon, BotIcon, ExternalLinkIcon, GaugeIcon, InfoIcon, LockIcon, ShieldCheckIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/action-button";
import { AssignmentStatusBadge } from "@/components/assignment-status";
import { LimitRequestForm, SupportRulesForm, UsageLimitsForm } from "@/components/control-center/forms";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { effectiveTeaching } from "@/lib/assignment";
import { formatDateTime } from "@/lib/format";
import { ANSWER_POLICY_LABELS } from "@/lib/persona";
import { SOURCES_MODE_LABELS } from "@/lib/resources";
import { USAGE_LIMIT_KEYS, USAGE_LIMIT_LABELS, formatUsd } from "@/lib/usage";
import { setPersonalizationAction } from "@/server/actions/assessments";
import { setAiEnabledAction, setGeneralChatAction } from "@/server/actions/classrooms";
import { setClassroomAgentAction } from "@/server/actions/agent";
import { setAssignmentAiSettingAction } from "@/server/actions/control-center";
import { getControlCenter } from "@/server/queries/control-center";

export const metadata: Metadata = { title: "Yapay zekâ kontrol merkezi" };

type Params = PageProps<"/ogretmen/siniflar/[id]/kontrol">;

const HISTORY_LABELS: Record<string, string> = {
  "classroom.ai_enabled": "Web robotu öğrencilere açıldı",
  "classroom.ai_disabled": "Web robotu öğrencilere kapatıldı",
  "classroom.general_chat_enabled": "Genel sohbet açıldı",
  "classroom.general_chat_disabled": "Genel sohbet kapatıldı",
  "classroom.personalization_enabled": "Kişiselleştirme sınıfta açıldı",
  "classroom.personalization_disabled": "Kişiselleştirme sınıfta kapatıldı",
  "classroom.transcript_access_enabled": "Konuşma metinlerine erişim açıldı (yönetici)",
  "classroom.transcript_access_disabled": "Konuşma metinlerine erişim kapatıldı (yönetici)",
  "classroom.retention_changed": "Konuşma saklama süresi değişti (yönetici)",
  "classroom.assessment_retention_changed": "Ölçme saklama süresi değişti (yönetici)",
  "classroom.usage_limits_changed": "Günlük kullanım sınırları değişti",
  "classroom.support_rules_changed": "Destek önerisi kuralı değişti",
  "assignment.create": "Ödev oluşturuldu",
  "assignment.update": "Ödev ayarları değişti",
  "assignment.publish": "Ödev yayımlandı",
  "assignment.archive": "Ödev arşivlendi",
  "assignment.restore": "Ödev arşivden çıkarıldı",
  "assignment.chat_enabled": "Ödevde robot sohbeti açıldı",
  "assignment.chat_disabled": "Ödevde robot sohbeti kapatıldı",
  "usage_limit_request.create": "Sınır artışı istendi",
  "usage_limit_request.approve": "Sınır artışı onaylandı (yönetici)",
  "usage_limit_request.reject": "Sınır artışı reddedildi (yönetici)",
  "classroom.agent_enabled": "Ajan sınıfta açıldı",
  "classroom.agent_disabled": "Ajan sınıfta kapatıldı",
  "assignment.agent_disabled": "Ajan bir ödevde hemen kapatıldı",
  "resource.upload": "Ders kaynağı yüklendi",
  "resource.replace": "Ders kaynağının dosyası değiştirildi",
  "resource.rename": "Ders kaynağının başlığı değiştirildi",
  "resource.archive": "Ders kaynağı arşivlendi",
  "resource.restore": "Ders kaynağı arşivden çıkarıldı",
  "resource.delete": "Ders kaynağı silindi",
};

const REQUEST_STATUS = { pending: "Bekliyor", approved: "Onaylandı", rejected: "Reddedildi" } as const;

function OnOff({ on, label }: { on: boolean; label?: string }) {
  return <Badge variant={on ? "outline" : "secondary"}>{label ?? (on ? "Açık" : "Kapalı")}</Badge>;
}

export default function ControlCenterPage({ params }: Params) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ControlCenter params={params} />
    </Suspense>
  );
}

async function ControlCenter({ params }: Pick<Params, "params">) {
  const { id } = await params;
  const data = await getControlCenter(id);
  const c = data.classroom;
  const archived = Boolean(c.archivedAt);
  const fields = { classroomId: c.id };
  const base = `/ogretmen/siniflar/${c.id}`;
  const { usage, limits } = data;
  const periods = [
    ["Bugün", usage.today],
    ["Son 7 gün", usage.week],
    ["Son 30 gün", usage.month],
  ] as const;

  return (
    <div className="grid gap-6">
      <Link href={base} className="text-sm text-muted-foreground hover:underline">
        ← {c.name}
      </Link>
      <PageHeader
        title="Yapay zekâ kontrol merkezi"
        description={`${c.name} · Robotla ilgili tüm sınıf ayarları tek yerde. Değişiklikler denetim kaydına yazılır.`}
      />

      <Alert>
        <InfoIcon />
        <AlertDescription className="grid gap-1">
          <span>
            <strong>Ölçülen</strong>: platformun saydığı mesaj, ses ve fotoğraf sayıları. <strong>Tahmin</strong>: bu
            sayılardan hesaplanan yaklaşık maliyet; sağlayıcı faturası değildir. <strong>Kurala dayalı öneri</strong>:
            ölçme sonuçlarına sabit bir kuralın uygulanması; yapay zekâ değildir. <strong>Yapay zekâ çıktısı</strong>:
            yalnızca robotun öğrencilere verdiği yanıtlar.
          </span>
          <span>
            İpucu sınırı ve cevap politikası yapay zekâya verilen talimatlardır; sunucu bunları sayamaz ya da garanti
            edemez. Sunucunun gerçekten uyguladıkları: kimin, hangi ödevde, hangi persona sürümüyle, günde kaç kez
            konuşabildiği; fotoğraf izni ve kişiselleştirme anahtarları.
          </span>
        </AlertDescription>
      </Alert>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <LockIcon className="size-4" aria-hidden />
            Platform ve yönetici kararları
          </CardTitle>
          <CardDescription>Bu ayarları öğretmenler değiştiremez; kapalıysa sınıf ayarınız ne olursa olsun kapalıdır.</CardDescription>
        </CardHeader>
        <CardContent>
          <Table data-testid="platform-gates">
            <TableHeader>
              <TableRow>
                <TableHead>Özellik</TableHead>
                <TableHead>Durum</TableHead>
                <TableHead>Kim karar verir</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell>Web robotu</TableCell>
                <TableCell>
                  <OnOff on={data.gates.webRobot} />
                </TableCell>
                <TableCell>Platform (WEB_ROBOT_ENABLED)</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Fotoğraf yükleme</TableCell>
                <TableCell>
                  <OnOff on={data.gates.images} />
                </TableCell>
                <TableCell>Platform (STUDENT_IMAGES_ENABLED ve özel depolama)</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Ölçme sonuçları</TableCell>
                <TableCell>
                  <OnOff on={data.gates.assessments} />
                </TableCell>
                <TableCell>Platform (ASSESSMENTS_ENABLED)</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Ölçme sonuçlarıyla kişiselleştirme</TableCell>
                <TableCell>
                  <OnOff on={data.gates.personalization} />
                </TableCell>
                <TableCell>Platform (PERSONALIZATION_ENABLED). Gerçek öğrenciler için okul izni, hukuki dayanak ve bilgilendirme belgelenene kadar kapalı kalır.</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Ders kaynakları (kaynak temelli yanıt)</TableCell>
                <TableCell data-testid="resources-gate">
                  <OnOff on={data.gates.resources} />
                </TableCell>
                <TableCell>Platform (RESOURCES_ENABLED ve özel depolama); ödev başına öğretmen</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Öğretmen denetimli ajan</TableCell>
                <TableCell data-testid="agent-gate">
                  <OnOff on={data.gates.agent} />
                </TableCell>
                <TableCell>Platform (yönetici anahtarı ve AGENTIC_ENABLED); sınıf ve ödev başına öğretmen</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Mini değerlendirmeler</TableCell>
                <TableCell data-testid="mini-assessments-gate">
                  <OnOff on={data.gates.miniAssessments} />
                </TableCell>
                <TableCell>Platform (MINI_ASSESSMENTS_ENABLED); değerlendirme başına öğretmen</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Değerlendirmede yapay zekâ yardımı (taslak soru, puan önerisi)</TableCell>
                <TableCell>
                  <OnOff on={data.gates.quizAi} />
                </TableCell>
                <TableCell>Platform (MINI_ASSESSMENT_AI_ENABLED); öneriler her zaman öğretmen onayı ister</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Konuşma metinlerine erişim</TableCell>
                <TableCell data-testid="transcript-status">
                  <OnOff
                    on={data.gates.transcripts && c.transcriptAccess}
                    label={
                      !data.gates.transcripts
                        ? "Platformda kapalı"
                        : c.transcriptAccess
                          ? "Açık (her okuma denetlenir)"
                          : "Kapalı: yönetici onayı gerekir"
                    }
                  />
                </TableCell>
                <TableCell>
                  Platform (TRANSCRIPT_ACCESS_ENABLED) ve sınıf için yönetici
                  {c.transcriptAccess && c.transcriptAccessBasis ? ` · Dayanak: ${c.transcriptAccessBasis}` : ""}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Sohbet erişimi</CardTitle>
          <CardDescription>Web robotu kapalıyken öğrenciler ne genel sohbeti ne de ödev sohbetlerini kullanabilir.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3 text-sm">
          <span className="flex items-center gap-2" data-testid="class-ai-status">
            Web robotu: <OnOff on={c.aiEnabled} />
          </span>
          <span className="flex items-center gap-2" data-testid="general-chat-switch">
            Genel sohbet: <OnOff on={c.generalChatEnabled} />
          </span>
          {!archived && (
            <>
              <ActionButton
                action={setAiEnabledAction}
                fields={{ ...fields, aiEnabled: String(!c.aiEnabled) }}
                variant="outline"
                size="sm"
                confirm={
                  c.aiEnabled
                    ? undefined
                    : {
                        title: "Web robotu öğrencilere açılsın mı?",
                        description:
                          "Sınıftaki öğrenciler robotla konuşabilir. Her mesaj yapay zekâ servislerine gönderilir ve kullanım ücreti oluşturur; günlük sınırlar uygulanır.",
                        confirmLabel: "Öğrencilere aç",
                      }
                }
              >
                {c.aiEnabled ? "Web robotunu kapat" : "Web robotunu aç"}
              </ActionButton>
              <ActionButton
                action={setGeneralChatAction}
                fields={{ ...fields, generalChatEnabled: String(!c.generalChatEnabled) }}
                variant="outline"
                size="sm"
              >
                {c.generalChatEnabled ? "Genel sohbeti kapat" : "Genel sohbeti aç"}
              </ActionButton>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Ödevler, personalar ve yardım kuralları</CardTitle>
          <CardDescription>
            Fotoğraf ve kişiselleştirme değişiklikleri ödev formundaki gibi kaydedilir: ödev yeni bir revizyona geçer ve
            öğrencilerin bir sonraki mesajı yeni ayarlarla yeni bir konuşma başlatır. Ödev sohbetini açıp kapatmak yalnızca
            erişimi değiştirir. Personaları{" "}
            <Link href="/ogretmen/personalar" className="underline underline-offset-2">
              Personalar
            </Link>{" "}
            sayfasından yönetirsiniz.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {data.assignments.length === 0 ? (
            <p className="text-sm text-muted-foreground">Bu sınıfta ödev yok.</p>
          ) : (
            <Table data-testid="assignment-controls">
              <TableHeader>
                <TableRow>
                  <TableHead>Ödev</TableHead>
                  <TableHead>Persona</TableHead>
                  <TableHead>Robot sohbeti</TableHead>
                  <TableHead>Fotoğraf</TableHead>
                  <TableHead>Kişiselleştirme</TableHead>
                  <TableHead>Ders kaynakları</TableHead>
                  <TableHead>Ajan</TableHead>
                  <TableHead>Yardım kuralları (talimat)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.assignments.map((a) => {
                  const editable = a.status !== "archived" && !archived;
                  const teaching = effectiveTeaching(a.teaching, a.policy);
                  const toggle = (setting: string, value: string, label: string) =>
                    editable ? (
                      <ActionButton
                        action={setAssignmentAiSettingAction}
                        fields={{ assignmentId: a.id, setting, value, revision: String(a.revision) }}
                        variant="ghost"
                        size="xs"
                      >
                        {label}
                      </ActionButton>
                    ) : null;
                  return (
                    <TableRow key={a.id} className="align-top" data-testid={`assignment-row-${a.id}`}>
                      <TableCell className="min-w-44">
                        <span className="grid gap-1">
                          <Link href={`${base}/odevler/${a.id}`} className="font-medium underline underline-offset-2">
                            {a.title}
                          </Link>
                          <span className="flex flex-wrap gap-1">
                            <AssignmentStatusBadge status={a.status} />
                          </span>
                          <span className="flex flex-wrap gap-2 text-xs">
                            {editable && (
                              <Link href={`${base}/odevler/${a.id}/duzenle`} className="underline underline-offset-2">
                                Düzenle
                              </Link>
                            )}
                            <Link href={`${base}/odevler/${a.id}/onizle`} className="underline underline-offset-2">
                              Önizle
                            </Link>
                          </span>
                        </span>
                      </TableCell>
                      <TableCell>
                        <Link href={`/ogretmen/personalar/${a.personaId}`} className="underline underline-offset-2">
                          {a.personaName}
                        </Link>{" "}
                        <span className="text-xs text-muted-foreground">sürüm {a.personaVersion}</span>
                      </TableCell>
                      <TableCell>
                        <span className="grid justify-items-start gap-1" data-testid="assignment-chat">
                          <OnOff on={a.chatEnabled && c.aiEnabled} label={!c.aiEnabled ? "Sınıfta kapalı" : undefined} />
                          {toggle("chatEnabled", String(!a.chatEnabled), a.chatEnabled ? "Kapat" : "Aç")}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className="grid justify-items-start gap-1" data-testid="assignment-images">
                          <OnOff on={a.imagesEnabled && data.gates.images} label={a.imagesEnabled && !data.gates.images ? "Açık (platform kapalı)" : undefined} />
                          {toggle("imagesEnabled", String(!a.imagesEnabled), a.imagesEnabled ? "Kapat" : "Aç")}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className="grid justify-items-start gap-1" data-testid="assignment-personalization-toggle">
                          <OnOff
                            on={a.personalization === "topic" && c.personalizationEnabled && data.gates.personalization}
                            label={
                              a.personalization === "topic" && !(c.personalizationEnabled && data.gates.personalization)
                                ? "Ödevde açık (etkili değil)"
                                : undefined
                            }
                          />
                          {toggle("personalization", a.personalization === "topic" ? "off" : "topic", a.personalization === "topic" ? "Kapat" : "Aç")}
                        </span>
                      </TableCell>
                      <TableCell className="text-xs" data-testid="assignment-agent">
                        <Link href={`/ogretmen/siniflar/${c.id}/odevler/${a.id}#ajan`} className="underline underline-offset-2">
                          {!a.agentConfigured ? "Yapılandırılmadı" : a.agentEnabled && c.agentEnabled && data.gates.agent ? "Açık" : a.agentEnabled ? "Ödevde açık (etkili değil)" : "Kapalı"}
                        </Link>
                      </TableCell>
                      <TableCell className="text-xs" data-testid="assignment-sources">
                        <Link href={`/ogretmen/siniflar/${c.id}/odevler/${a.id}#kaynaklar`} className="underline underline-offset-2">
                          {a.sourcesMode === "off"
                            ? "Kapalı"
                            : `${SOURCES_MODE_LABELS[a.sourcesMode]} · ${a.resourceCount} kaynak${data.gates.resources ? "" : " (platform kapalı)"}`}
                        </Link>
                      </TableCell>
                      <TableCell className="text-xs">
                        İpucu sınırı {teaching.hintLimit} · {ANSWER_POLICY_LABELS[teaching.answerPolicy]}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BotIcon className="size-4" aria-hidden />
            Öğretmen denetimli ajan
          </CardTitle>
          <CardDescription>
            Açıkken, her ödev için ayrıca yapılandırıp açtığınız ödevlerde ajan, izin verdiğiniz salt okunur araçlarla bir
            öğretim stratejisi seçer. Not, ödev, değerlendirme ve profil değiştiremez. Kapattığınızda sonraki mesajlar hemen
            sabit personayla yanıtlanır.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3 text-sm">
          <span data-testid="classroom-agent-status">
            Sınıfta: <OnOff on={c.agentEnabled} />
            {!data.gates.agent && " (platformda kapalı)"}
          </span>
          <ActionButton
            action={setClassroomAgentAction}
            fields={{ classroomId: c.id, enabled: String(!c.agentEnabled) }}
            variant={c.agentEnabled ? "destructive" : "outline"}
            size="sm"
          >
            {c.agentEnabled ? "Ajanı sınıfta kapat" : "Ajanı sınıfta aç"}
          </ActionButton>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BookOpenIcon className="size-4" aria-hidden />
            Ders kaynakları
          </CardTitle>
          <CardDescription>
            Yüklediğiniz materyaller yalnızca seçtiğiniz ödevlerde kullanılır. Kaynakları sunucu bulur; robotun gösterdiği
            kaynaklar sunucuda doğrulanır. “Yalnızca kaynaklara dayan” bir talimattır, garanti değildir.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm">
          <p data-testid="resource-summary">
            {data.resources.active} etkin kaynak ({data.resources.chunks} parça) · {data.resources.archived} arşivlenmiş · son 30
            günde {data.resources.citedLast30Days} yanıtta kaynak gösterildi (sayı ölçümdür).
          </p>
          <div>
            <Link href={`/ogretmen/siniflar/${c.id}/kaynaklar`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Kaynakları yönet
            </Link>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Ölçme sonuçlarıyla kişiselleştirme</CardTitle>
          <CardDescription>
            Varsayılan olarak kapalıdır. Etkili olması için platform, bu sınıf ve ödev ayrı ayrı açık olmalıdır; robot
            yalnızca öğrencinin o konudaki sonuç aralıklarını alır. Gerçek öğrencilerle okul izni, hukuki dayanak ve
            bilgilendirme belgelenmeden kullanmayın.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3 text-sm">
          <span className="flex items-center gap-2" data-testid="cc-personalization-status">
            Sınıfta: <OnOff on={c.personalizationEnabled} />
          </span>
          {!archived && (
            <ActionButton
              action={setPersonalizationAction}
              fields={{ classroomId: c.id, enabled: String(!c.personalizationEnabled) }}
              variant="outline"
              size="sm"
              confirm={
                c.personalizationEnabled
                  ? undefined
                  : {
                      title: "Kişiselleştirme bu sınıfta açılsın mı?",
                      description:
                        "Yalnızca kişiselleştirmeyi açtığınız ödevlerde, öğrencinin o konudaki sonuç aralıkları robota gönderilir. Gerçek öğrencilerle okul izni ve bilgilendirme olmadan kullanmayın.",
                      confirmLabel: "Sınıfta aç",
                    }
              }
            >
              {c.personalizationEnabled ? "Sınıfta kapat" : "Sınıfta aç"}
            </ActionButton>
          )}
          {data.gates.assessments && (
            <Link href={`${base}/olcme`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              Ölçme sonuçları
              <ExternalLinkIcon aria-hidden />
            </Link>
          )}
        </CardContent>
      </Card>

      <Card id="kullanim">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <GaugeIcon className="size-4" aria-hidden />
            Kullanım ve günlük sınırlar
          </CardTitle>
          <CardDescription>
            Sınırlar sunucuda, Türkiye saatine göre her gün uygulanır; dolunca öğrenci o gün bu sınıfta robotu
            kullanamaz. Bunlara ek olarak platformun kişi başı genel sınırları her sınıf için geçerlidir.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6">
          <section className="grid gap-2" aria-labelledby="measured-usage">
            <h3 id="measured-usage" className="text-sm font-medium">
              Ölçülen kullanım (öğrenciler)
            </h3>
            <div className="overflow-x-auto">
              <Table data-testid="measured-usage">
                <TableHeader>
                  <TableRow>
                    <TableHead />
                    {periods.map(([label]) => (
                      <TableHead key={label} className="text-right">
                        {label}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(
                    [
                      ["Mesaj", "turns"],
                      ["Sesli mesaj / yanıt", "voice"],
                      ["Fotoğraflı mesaj", "images"],
                      ["Hatayla biten", "failed"],
                    ] as const
                  ).map(([label, key]) => (
                    <TableRow key={key}>
                      <TableCell>{label}</TableCell>
                      {periods.map(([period, totals]) => (
                        <TableCell key={period} className="text-right tabular-nums">
                          {totals.student[key]}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell>Öğretmen önizlemeleri</TableCell>
                    {periods.map(([period, totals]) => (
                      <TableCell key={period} className="text-right tabular-nums">
                        {totals.preview.turns}
                      </TableCell>
                    ))}
                  </TableRow>
                  <TableRow>
                    <TableCell>Ajan karar adımları</TableCell>
                    {periods.map(([period, totals]) => (
                      <TableCell key={period} className="text-right tabular-nums">
                        {totals.agent.turns}
                      </TableCell>
                    ))}
                  </TableRow>
                  <TableRow>
                    <TableCell>Değerlendirme yardımı (öğretmen, yapay zekâ)</TableCell>
                    {periods.map(([period, totals]) => (
                      <TableCell key={period} className="text-right tabular-nums">
                        {totals.assessment.turns}
                      </TableCell>
                    ))}
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          </section>

          <section className="grid gap-2 rounded-lg border border-dashed p-3" aria-labelledby="estimated-cost">
            <h3 id="estimated-cost" className="text-sm font-medium">
              Tahmini maliyet (doğrulanmamış tahmin; sağlayıcı faturası değildir)
            </h3>
            <dl className="grid grid-cols-3 gap-3 text-sm" data-testid="estimated-cost">
              {periods.map(([label, totals]) => (
                <div key={label} className="grid gap-0.5">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="tabular-nums">~{formatUsd(totals.student.estimatedCost + totals.preview.estimatedCost + totals.assessment.estimatedCost + totals.agent.estimatedCost)}</dd>
                </div>
              ))}
            </dl>
            <p className="text-xs text-muted-foreground">
              Doğrulanmamış liste fiyatı varsayımlarıyla hesaplanır (Claude jetonları, konuşmadan yazıya çevirme ve sesli
              yanıt; ses fiyatları bu kurulum için hiç doğrulanmadı). Son 30
              günün jetonlarının{" "}
              {usage.month.student.tokens + usage.month.preview.tokens + usage.month.assessment.tokens + usage.month.agent.tokens
                ? Math.round(
                    ((usage.month.student.measuredTokens + usage.month.preview.measuredTokens + usage.month.assessment.measuredTokens + usage.month.agent.measuredTokens) /
                      (usage.month.student.tokens + usage.month.preview.tokens + usage.month.assessment.tokens + usage.month.agent.tokens)) *
                      100,
                  )
                : 0}
              %&apos;i sağlayıcının bildirdiği sayılardır; kalanı istek boyutundan yapılan tahmindir (ör. geliştirme
              ortamındaki simülasyon). Gerçek tutarlar için sağlayıcı faturasına bakın.
            </p>
          </section>

          <section className="grid gap-2" aria-labelledby="limits-now">
            <h3 id="limits-now" className="text-sm font-medium">
              Bugün uygulanan sınırlar
            </h3>
            <div className="overflow-x-auto">
              <Table data-testid="effective-limits">
                <TableHeader>
                  <TableRow>
                    <TableHead>Sınır</TableHead>
                    <TableHead className="text-right">Uygulanan</TableHead>
                    <TableHead className="text-right">Platform varsayılanı</TableHead>
                    <TableHead className="text-right">Platform üst sınırı</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {USAGE_LIMIT_KEYS.map((key) => (
                    <TableRow key={key}>
                      <TableCell>{USAGE_LIMIT_LABELS[key]}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {limits.effective[key]}
                        {limits.overrides[key] !== undefined && <span className="ml-1 text-xs text-muted-foreground">(sınıf)</span>}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{limits.policy.defaults[key]}</TableCell>
                      <TableCell className="text-right tabular-nums">{limits.policy.ceilings[key]}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </section>

          <section className="grid gap-2" aria-labelledby="students-today">
            <h3 id="students-today" className="text-sm font-medium">
              Öğrencilerin bugünkü kullanımı
            </h3>
            {usage.students.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sınıfta öğrenci yok.</p>
            ) : (
              <div className="overflow-x-auto">
                <Table data-testid="student-usage">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Öğrenci</TableHead>
                      <TableHead className="text-right">Mesaj</TableHead>
                      <TableHead className="text-right">Ses</TableHead>
                      <TableHead className="text-right">Fotoğraf</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {usage.students.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell>{s.name}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {s.messages} / {limits.effective.studentMessagesPerDay}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {s.voice} / {limits.effective.studentVoicePerDay}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {s.images} / {limits.effective.studentImagesPerDay}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </section>

          {!archived && (
            <>
              <section className="grid gap-2" aria-labelledby="set-limits">
                <h3 id="set-limits" className="text-sm font-medium">
                  Sınıfın sınırlarını ayarla
                </h3>
                <p className="text-xs text-muted-foreground">
                  Platform varsayılanına kadar istediğiniz değeri kendiniz verebilirsiniz. Daha yüksek bir değer için
                  aşağıdan yöneticiden onay isteyin; platform üst sınırı hiçbir durumda aşılmaz.
                </p>
                <UsageLimitsForm
                  classroomId={c.id}
                  overrides={limits.overrides}
                  defaults={limits.policy.defaults}
                  teacherMax={limits.teacherMax}
                />
              </section>

              <section className="grid gap-2" aria-labelledby="request-limits">
                <h3 id="request-limits" className="text-sm font-medium">
                  Daha yüksek sınır iste
                </h3>
                {data.pendingRequest ? (
                  <p className="text-sm" data-testid="pending-limit-request">
                    {formatDateTime(data.pendingRequest.createdAt)} tarihli talebiniz yöneticide bekliyor.
                  </p>
                ) : (
                  <LimitRequestForm classroomId={c.id} ceilings={limits.policy.ceilings} />
                )}
                {data.requests.length > 0 && (
                  <ul className="grid gap-1 text-xs" data-testid="limit-requests">
                    {data.requests.map((r) => (
                      <li key={r.id}>
                        {formatDateTime(r.createdAt)} · {REQUEST_STATUS[r.status]}
                        {r.resolution && ` · Gerekçe: ${r.resolution}`}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
        </CardContent>
      </Card>

      {data.gates.assessments && (
        <Card id="destek">
          <CardHeader>
            <CardTitle>Destek önerileri (kurala dayalı)</CardTitle>
            <CardDescription>
              Ölçme sonuçlarına bu sınıfın kuralı uygulanır; yapay zekâ kullanılmaz ve bir not, etiket ya da kalıcı bir
              değerlendirme değildir. Her öneri dayandığı sonuçlarla birlikte Ölçme sonuçları sayfasındadır. Sınıf
              önerileri en az 5 öğrencinin sonucuyla hesaplanır.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 text-sm">
            {data.support && (
              <p data-testid="support-summary">
                {data.support.results} sonuç üzerinden{" "}
                {data.support.suggestions.filter((s) => s.scope === "student").length} öğrenci ve{" "}
                {data.support.suggestions.filter((s) => s.scope === "class").length} sınıf önerisi.{" "}
                <Link href={`${base}/olcme`} className="underline underline-offset-2">
                  Önerileri ve kanıtlarını gör
                </Link>
              </p>
            )}
            {!archived && <SupportRulesForm classroomId={c.id} rules={data.rules} />}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheckIcon className="size-4" aria-hidden />
            Ayar değişiklikleri
          </CardTitle>
          <CardDescription>Son {data.history.length} değişiklik. Kayıtlarda öğrenci içeriği ya da notu bulunmaz.</CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="grid gap-1 text-sm" data-testid="settings-history">
            {data.history.map((h) => (
              <li key={h.id} className="flex flex-wrap justify-between gap-2 border-b pb-1 last:border-0">
                <span>
                  {HISTORY_LABELS[h.action] ?? h.action}
                  {h.actorName && <span className="text-muted-foreground"> · {h.actorName}</span>}
                </span>
                <span className="text-xs text-muted-foreground">{formatDateTime(h.createdAt)}</span>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}
