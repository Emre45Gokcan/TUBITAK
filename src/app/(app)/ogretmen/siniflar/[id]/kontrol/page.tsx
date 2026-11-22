import {
  BookOpenIcon,
  BotIcon,
  ChevronDownIcon,
  ClipboardListIcon,
  ExternalLinkIcon,
  GaugeIcon,
  HistoryIcon,
  InfoIcon,
  LayoutDashboardIcon,
  LifeBuoyIcon,
  MessageCircleIcon,
  MessagesSquareIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  UserCogIcon,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { type ReactNode, Suspense } from "react";
import { ActionButton } from "@/components/action-button";
import { AssignmentStatusBadge } from "@/components/assignment-status";
import { LimitRequestForm, SupportRulesForm, UsageLimitsForm } from "@/components/control-center/forms";
import { ControlCenterTabs } from "@/components/control-center/tabs";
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

/** One class-wide switch: what it does, its state and the button that flips it. */
function SwitchRow({
  icon,
  title,
  description,
  status,
  action,
  note,
}: {
  icon: ReactNode;
  title: string;
  description: ReactNode;
  status: ReactNode;
  action?: ReactNode;
  note?: ReactNode;
}) {
  return (
    <li className="grid gap-3 py-4 first:pt-0 last:pb-0 sm:grid-cols-[1fr_auto] sm:items-center">
      <div className="flex gap-3">
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
          {icon}
        </span>
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{title}</span>
            {status}
          </div>
          <p className="text-sm text-muted-foreground">{description}</p>
          {note && <p className="text-xs text-amber-700 dark:text-amber-400">{note}</p>}
        </div>
      </div>
      {action && <div className="flex flex-wrap gap-2 sm:justify-end">{action}</div>}
    </li>
  );
}

function Stat({ label, value, hint, href }: { label: string; value: ReactNode; hint?: ReactNode; href?: string }) {
  const body = (
    <>
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-2xl font-semibold tabular-nums">{value}</span>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </>
  );
  const className = "grid gap-0.5 rounded-lg border p-3";
  return href ? (
    <a href={href} className={`${className} transition-colors hover:bg-muted/50`}>
      {body}
    </a>
  ) : (
    <div className={className}>{body}</div>
  );
}

function SectionCard({
  icon,
  title,
  description,
  children,
  id,
}: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  return (
    <Card id={id}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {icon}
          {title}
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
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
  const totalCost = (t: (typeof periods)[number][1]) =>
    t.student.estimatedCost + t.preview.estimatedCost + t.assessment.estimatedCost + t.agent.estimatedCost;
  const liveAssignments = data.assignments.filter((a) => a.status !== "archived");
  const chatOpen = liveAssignments.filter((a) => a.chatEnabled && c.aiEnabled).length;
  const platformOff = (on: boolean) => (on ? undefined : "Yönetici bu özelliği platformda kapattı; sınıfta açsanız da çalışmaz.");

  const overview = (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Bugünkü öğrenci mesajı"
          value={usage.today.student.turns}
          hint={`Öğrenci başı sınır: ${limits.effective.studentMessagesPerDay}`}
          href="#kullanim"
        />
        <Stat label="Bugünkü tahmini maliyet" value={`~${formatUsd(totalCost(usage.today))}`} hint="Tahmin, fatura değil" href="#kullanim" />
        <Stat
          label="Robot sohbeti açık ödev"
          value={`${chatOpen} / ${liveAssignments.length}`}
          hint={c.aiEnabled ? undefined : "Web robotu sınıfta kapalı"}
          href="#odevler"
        />
        <Stat label="Etkin ders kaynağı" value={data.resources.active} hint={`${data.resources.archived} arşivlenmiş`} href="#icerik" />
      </div>

      <SectionCard
        title="Sınıf anahtarları"
        description="Bu sınıftaki bütün ödevleri etkileyen ana ayarlar. Ödev bazındaki ayarlar Ödevler sekmesindedir."
      >
        <ul className="grid divide-y">
          <SwitchRow
            icon={<MessageCircleIcon className="size-4" aria-hidden />}
            title="Web robotu"
            description="Kapalıyken öğrenciler ne genel sohbeti ne de ödev sohbetlerini kullanabilir."
            status={
              <span data-testid="class-ai-status" className="contents">
                <OnOff on={c.aiEnabled} />
              </span>
            }
            note={platformOff(data.gates.webRobot)}
            action={
              !archived && (
                <ActionButton
                  action={setAiEnabledAction}
                  fields={{ ...fields, aiEnabled: String(!c.aiEnabled) }}
                  variant={c.aiEnabled ? "outline" : "default"}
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
              )
            }
          />
          <SwitchRow
            icon={<MessagesSquareIcon className="size-4" aria-hidden />}
            title="Genel sohbet"
            description="Öğrenciler bir ödeve bağlı olmadan da robotla konuşabilir."
            status={
              <span data-testid="general-chat-switch" className="contents">
                <OnOff on={c.generalChatEnabled && c.aiEnabled} label={c.generalChatEnabled && !c.aiEnabled ? "Açık (web robotu kapalı)" : undefined} />
              </span>
            }
            action={
              !archived && (
                <ActionButton
                  action={setGeneralChatAction}
                  fields={{ ...fields, generalChatEnabled: String(!c.generalChatEnabled) }}
                  variant="outline"
                  size="sm"
                >
                  {c.generalChatEnabled ? "Genel sohbeti kapat" : "Genel sohbeti aç"}
                </ActionButton>
              )
            }
          />
          <SwitchRow
            icon={<BotIcon className="size-4" aria-hidden />}
            title="Öğretmen denetimli ajan"
            description="Ayrıca yapılandırıp açtığınız ödevlerde, izin verdiğiniz salt okunur araçlarla bir öğretim stratejisi seçer. Not, ödev, değerlendirme ve profil değiştiremez. Kapattığınızda sonraki mesajlar hemen sabit personayla yanıtlanır."
            status={
              <span data-testid="classroom-agent-status" className="contents">
                <OnOff on={c.agentEnabled} />
              </span>
            }
            note={platformOff(data.gates.agent)}
            action={
              <ActionButton
                action={setClassroomAgentAction}
                fields={{ classroomId: c.id, enabled: String(!c.agentEnabled) }}
                variant={c.agentEnabled ? "destructive" : "outline"}
                size="sm"
              >
                {c.agentEnabled ? "Ajanı sınıfta kapat" : "Ajanı sınıfta aç"}
              </ActionButton>
            }
          />
          <SwitchRow
            icon={<UserCogIcon className="size-4" aria-hidden />}
            title="Ölçme sonuçlarıyla kişiselleştirme"
            description="Etkili olması için platform, bu sınıf ve ödev ayrı ayrı açık olmalıdır; robot yalnızca öğrencinin o konudaki sonuç aralıklarını alır. Gerçek öğrencilerle okul izni, hukuki dayanak ve bilgilendirme belgelenmeden kullanmayın."
            status={
              <span data-testid="cc-personalization-status" className="contents">
                <OnOff on={c.personalizationEnabled} />
              </span>
            }
            note={platformOff(data.gates.personalization)}
            action={
              <>
                {data.gates.assessments && (
                  <Link href={`${base}/olcme`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                    Ölçme sonuçları
                    <ExternalLinkIcon aria-hidden />
                  </Link>
                )}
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
              </>
            }
          />
        </ul>
      </SectionCard>

      <details className="group rounded-lg border p-4 text-sm">
        <summary className="flex cursor-pointer list-none items-center gap-2 font-medium">
          <InfoIcon className="size-4 text-muted-foreground" aria-hidden />
          Bu sayfadaki terimler ve sunucunun gerçekten uyguladıkları
          <ChevronDownIcon className="ml-auto size-4 transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <div className="mt-3 grid gap-2 text-muted-foreground">
          <p>
            <strong className="text-foreground">Ölçülen</strong>: platformun saydığı mesaj, ses ve fotoğraf sayıları.{" "}
            <strong className="text-foreground">Tahmin</strong>: bu sayılardan hesaplanan yaklaşık maliyet; sağlayıcı faturası
            değildir. <strong className="text-foreground">Kurala dayalı öneri</strong>: ölçme sonuçlarına sabit bir kuralın
            uygulanması; yapay zekâ değildir. <strong className="text-foreground">Yapay zekâ çıktısı</strong>: yalnızca robotun
            öğrencilere verdiği yanıtlar.
          </p>
          <p>
            İpucu sınırı ve cevap politikası yapay zekâya verilen talimatlardır; sunucu bunları sayamaz ya da garanti edemez.
            Sunucunun gerçekten uyguladıkları: kimin, hangi ödevde, hangi persona sürümüyle, günde kaç kez konuşabildiği;
            fotoğraf izni ve kişiselleştirme anahtarları. Bütün değişiklikler denetim kaydına yazılır.
          </p>
        </div>
      </details>
    </>
  );

  const assignmentsTab = (
    <SectionCard
      icon={<ClipboardListIcon className="size-4" aria-hidden />}
      title="Ödev bazında robot ayarları"
      description={
        <>
          Fotoğraf ve kişiselleştirme değişiklikleri ödevi yeni bir revizyona geçirir; öğrencilerin bir sonraki mesajı yeni
          ayarlarla yeni bir konuşma başlatır. Robot sohbetini açıp kapatmak yalnızca erişimi değiştirir. Ajan ve kaynak
          ayarları ödev sayfasındadır; personaları{" "}
          <Link href="/ogretmen/personalar" className="underline underline-offset-2">
            Personalar
          </Link>{" "}
          sayfasından yönetirsiniz.
        </>
      }
    >
      {data.assignments.length === 0 ? (
        <p className="text-sm text-muted-foreground">Bu sınıfta ödev yok.</p>
      ) : (
        <div className="overflow-x-auto">
          <Table data-testid="assignment-controls">
            <TableHeader>
              <TableRow>
                <TableHead>Ödev</TableHead>
                <TableHead>Robot sohbeti</TableHead>
                <TableHead>Fotoğraf</TableHead>
                <TableHead>Kişiselleştirme</TableHead>
                <TableHead>Ders kaynakları</TableHead>
                <TableHead>Ajan</TableHead>
                <TableHead>Persona ve yardım kuralları</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.assignments.map((a) => {
                const editable = a.status !== "archived" && !archived;
                const teaching = effectiveTeaching(a.teaching, a.policy);
                const toggle = (setting: string, value: string, on: boolean) =>
                  editable ? (
                    <ActionButton
                      action={setAssignmentAiSettingAction}
                      fields={{ assignmentId: a.id, setting, value, revision: String(a.revision) }}
                      variant="outline"
                      size="xs"
                    >
                      {on ? "Kapat" : "Aç"}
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
                      <span className="grid justify-items-start gap-1.5" data-testid="assignment-chat">
                        <OnOff on={a.chatEnabled && c.aiEnabled} label={!c.aiEnabled ? "Sınıfta kapalı" : undefined} />
                        {toggle("chatEnabled", String(!a.chatEnabled), a.chatEnabled)}
                      </span>
                    </TableCell>
                    <TableCell>
                      <span className="grid justify-items-start gap-1.5" data-testid="assignment-images">
                        <OnOff
                          on={a.imagesEnabled && data.gates.images}
                          label={a.imagesEnabled && !data.gates.images ? "Açık (platform kapalı)" : undefined}
                        />
                        {toggle("imagesEnabled", String(!a.imagesEnabled), a.imagesEnabled)}
                      </span>
                    </TableCell>
                    <TableCell>
                      <span className="grid justify-items-start gap-1.5" data-testid="assignment-personalization-toggle">
                        <OnOff
                          on={a.personalization === "topic" && c.personalizationEnabled && data.gates.personalization}
                          label={
                            a.personalization === "topic" && !(c.personalizationEnabled && data.gates.personalization)
                              ? "Ödevde açık (etkili değil)"
                              : undefined
                          }
                        />
                        {toggle("personalization", a.personalization === "topic" ? "off" : "topic", a.personalization === "topic")}
                      </span>
                    </TableCell>
                    <TableCell className="text-xs" data-testid="assignment-sources">
                      <Link href={`${base}/odevler/${a.id}#kaynaklar`} className="underline underline-offset-2">
                        {a.sourcesMode === "off"
                          ? "Kapalı"
                          : `${SOURCES_MODE_LABELS[a.sourcesMode]} · ${a.resourceCount} kaynak${data.gates.resources ? "" : " (platform kapalı)"}`}
                      </Link>
                    </TableCell>
                    <TableCell className="text-xs" data-testid="assignment-agent">
                      <Link href={`${base}/odevler/${a.id}#ajan`} className="underline underline-offset-2">
                        {!a.agentConfigured
                          ? "Yapılandırılmadı"
                          : a.agentEnabled && c.agentEnabled && data.gates.agent
                            ? "Açık"
                            : a.agentEnabled
                              ? "Ödevde açık (etkili değil)"
                              : "Kapalı"}
                      </Link>
                    </TableCell>
                    <TableCell className="text-xs">
                      <span className="grid gap-1">
                        <span>
                          <Link href={`/ogretmen/personalar/${a.personaId}`} className="underline underline-offset-2">
                            {a.personaName}
                          </Link>{" "}
                          <span className="text-muted-foreground">sürüm {a.personaVersion}</span>
                        </span>
                        <span className="text-muted-foreground">
                          İpucu sınırı {teaching.hintLimit} · {ANSWER_POLICY_LABELS[teaching.answerPolicy]}
                        </span>
                      </span>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </SectionCard>
  );

  const contentTab = (
    <>
      <SectionCard
        icon={<BookOpenIcon className="size-4" aria-hidden />}
        title="Ders kaynakları"
        description="Yüklediğiniz materyaller yalnızca seçtiğiniz ödevlerde kullanılır. Kaynakları sunucu bulur; robotun gösterdiği kaynaklar sunucuda doğrulanır. “Yalnızca kaynaklara dayan” bir talimattır, garanti değildir."
      >
        <div className="grid gap-3 text-sm">
          {!data.gates.resources && (
            <p className="text-xs text-amber-700 dark:text-amber-400">{platformOff(false)}</p>
          )}
          <p data-testid="resource-summary">
            {data.resources.active} etkin kaynak ({data.resources.chunks} parça) · {data.resources.archived} arşivlenmiş · son 30
            günde {data.resources.citedLast30Days} yanıtta kaynak gösterildi (sayı ölçümdür).
          </p>
          <div>
            <Link href={`${base}/kaynaklar`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Kaynakları yönet
            </Link>
          </div>
        </div>
      </SectionCard>

      {data.gates.assessments ? (
        <SectionCard
          id="destek"
          icon={<LifeBuoyIcon className="size-4" aria-hidden />}
          title="Destek önerileri (kurala dayalı)"
          description="Ölçme sonuçlarına bu sınıfın kuralı uygulanır; yapay zekâ kullanılmaz ve bir not, etiket ya da kalıcı bir değerlendirme değildir. Her öneri dayandığı sonuçlarla birlikte Ölçme sonuçları sayfasındadır. Sınıf önerileri en az 5 öğrencinin sonucuyla hesaplanır."
        >
          <div className="grid gap-4 text-sm">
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
          </div>
        </SectionCard>
      ) : null}
    </>
  );

  const usageTab = (
    <>
      <SectionCard
        icon={<GaugeIcon className="size-4" aria-hidden />}
        title="Ölçülen kullanım"
        description="Platformun saydığı gerçek kullanım. Maliyet bu sayılardan hesaplanan bir tahmindir."
      >
        <div className="grid gap-6">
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
                      ["Mesaj", (t: (typeof periods)[number][1]) => t.student.turns],
                      ["Sesli mesaj / yanıt", (t: (typeof periods)[number][1]) => t.student.voice],
                      ["Fotoğraflı mesaj", (t: (typeof periods)[number][1]) => t.student.images],
                      ["Hatayla biten", (t: (typeof periods)[number][1]) => t.student.failed],
                      ["Öğretmen önizlemeleri", (t: (typeof periods)[number][1]) => t.preview.turns],
                      ["Ajan karar adımları", (t: (typeof periods)[number][1]) => t.agent.turns],
                      ["Değerlendirme yardımı (öğretmen, yapay zekâ)", (t: (typeof periods)[number][1]) => t.assessment.turns],
                    ] as const
                  ).map(([label, pick]) => (
                    <TableRow key={label}>
                      <TableCell>{label}</TableCell>
                      {periods.map(([period, totals]) => (
                        <TableCell key={period} className="text-right tabular-nums">
                          {pick(totals)}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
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
                  <dd className="tabular-nums">~{formatUsd(totalCost(totals))}</dd>
                </div>
              ))}
            </dl>
            <p className="text-xs text-muted-foreground">
              Doğrulanmamış liste fiyatı varsayımlarıyla hesaplanır (Claude jetonları, konuşmadan yazıya çevirme ve sesli
              yanıt; ses fiyatları bu kurulum için hiç doğrulanmadı). Son 30 günün jetonlarının{" "}
              {usage.month.student.tokens + usage.month.preview.tokens + usage.month.assessment.tokens + usage.month.agent.tokens
                ? Math.round(
                    ((usage.month.student.measuredTokens +
                      usage.month.preview.measuredTokens +
                      usage.month.assessment.measuredTokens +
                      usage.month.agent.measuredTokens) /
                      (usage.month.student.tokens + usage.month.preview.tokens + usage.month.assessment.tokens + usage.month.agent.tokens)) *
                      100,
                  )
                : 0}
              %&apos;i sağlayıcının bildirdiği sayılardır; kalanı istek boyutundan yapılan tahmindir (ör. geliştirme
              ortamındaki simülasyon). Gerçek tutarlar için sağlayıcı faturasına bakın.
            </p>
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
        </div>
      </SectionCard>

      <SectionCard
        icon={<SlidersHorizontalIcon className="size-4" aria-hidden />}
        title="Günlük sınırlar"
        description="Sınırlar sunucuda, Türkiye saatine göre her gün uygulanır; dolunca öğrenci o gün bu sınıfta robotu kullanamaz. Bunlara ek olarak platformun kişi başı genel sınırları her sınıf için geçerlidir."
      >
        <div className="grid gap-6">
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

          {!archived && (
            <div className="grid gap-6 lg:grid-cols-2">
              <section className="grid content-start gap-2 rounded-lg border p-4" aria-labelledby="set-limits">
                <h3 id="set-limits" className="text-sm font-medium">
                  Sınıfın sınırlarını ayarla
                </h3>
                <p className="text-xs text-muted-foreground">
                  Platform varsayılanına kadar istediğiniz değeri kendiniz verebilirsiniz. Daha yüksek bir değer için
                  yöneticiden onay isteyin; platform üst sınırı hiçbir durumda aşılmaz.
                </p>
                <UsageLimitsForm
                  classroomId={c.id}
                  overrides={limits.overrides}
                  defaults={limits.policy.defaults}
                  teacherMax={limits.teacherMax}
                />
              </section>

              <section className="grid content-start gap-2 rounded-lg border p-4" aria-labelledby="request-limits">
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
            </div>
          )}
        </div>
      </SectionCard>
    </>
  );

  const historyTab = (
    <SectionCard
      icon={<ShieldCheckIcon className="size-4" aria-hidden />}
      title="Ayar değişiklikleri"
      description={`Son ${data.history.length} değişiklik. Kayıtlarda öğrenci içeriği ya da notu bulunmaz.`}
    >
      {data.history.length === 0 ? (
        <p className="text-sm text-muted-foreground">Henüz bir değişiklik yok.</p>
      ) : (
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
      )}
    </SectionCard>
  );

  return (
    <div className="grid gap-6">
      <Link href={base} className="text-sm text-muted-foreground hover:underline">
        ← {c.name}
      </Link>
      <PageHeader
        title="Yapay zekâ kontrol merkezi"
        description={`${c.name} · Robotla ilgili tüm sınıf ayarları tek yerde. Değişiklikler denetim kaydına yazılır.`}
      />
      {archived && (
        <Alert>
          <InfoIcon />
          <AlertDescription>Bu sınıf arşivlendi; ayarlar yalnızca görüntülenebilir.</AlertDescription>
        </Alert>
      )}

      <ControlCenterTabs
        tabs={[
          { value: "genel", label: "Genel bakış", icon: <LayoutDashboardIcon className="size-4" aria-hidden />, content: overview },
          {
            value: "odevler",
            label: "Ödevler",
            icon: <ClipboardListIcon className="size-4" aria-hidden />,
            badge: liveAssignments.length,
            content: assignmentsTab,
          },
          {
            value: "icerik",
            label: "Kaynaklar ve destek",
            icon: <BookOpenIcon className="size-4" aria-hidden />,
            anchors: ["destek", "kaynaklar"],
            content: contentTab,
          },
          {
            value: "kullanim",
            label: "Kullanım ve sınırlar",
            icon: <GaugeIcon className="size-4" aria-hidden />,
            badge: data.pendingRequest ? "1 talep" : undefined,
            content: usageTab,
          },
          { value: "gecmis", label: "Geçmiş", icon: <HistoryIcon className="size-4" aria-hidden />, content: historyTab },
        ]}
      />
    </div>
  );
}
