import {
  BotIcon,
  ChartColumnIcon,
  ClipboardListIcon,
  GraduationCapIcon,
  KeyRoundIcon,
  PencilIcon,
  PlusIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import Link from "next/link";
import { ActionButton } from "@/components/action-button";
import { AssignmentStatusBadge } from "@/components/assignment-status";
import { ClassroomBanner } from "@/components/classroom-visuals";
import { ClassroomPrivacyForm } from "@/components/classroom-privacy-form";
import { CopyButton } from "@/components/copy-button";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatDateTime } from "@/lib/format";
import { SUBJECT_LABELS, type Subject } from "@/lib/persona";
import {
  regenerateJoinCodeAction,
  removeStudentAction,
  setAiEnabledAction,
  setArchivedAction,
  setGeneralChatAction,
  setJoinEnabledAction,
} from "@/server/actions/classrooms";
import { assessmentsEnabled, defaultAssessmentRetentionDays, personalizationAllowed } from "@/server/assessments/config";
import { webRobotEnabled } from "@/server/companion/config";
import { defaultRetentionDays, transcriptAccessAllowed } from "@/server/privacy/config";
import type { listManagedAssignments } from "@/server/queries/assignments";
import type { getManagedClassroom } from "@/server/queries/classrooms";

type Props = Awaited<ReturnType<typeof getManagedClassroom>> & {
  assignments: Awaited<ReturnType<typeof listManagedAssignments>>;
};

/** Classroom management view shared by the owning teacher and admins. */
export async function ClassroomDetail({ viewer, classroom: c, students, assignments }: Props) {
  const isOwner = viewer.role === "teacher" && viewer.id === c.teacherId;
  const archived = Boolean(c.archivedAt);
  const fields = { classroomId: c.id };
  const retentionDays = c.retentionDays ?? defaultRetentionDays();
  const [webRobot, transcriptGate, assessments, personalization] = await Promise.all([
    webRobotEnabled(),
    transcriptAccessAllowed(),
    assessmentsEnabled(),
    personalizationAllowed(),
  ]);
  const transcripts = transcriptGate && c.transcriptAccess;

  return (
    <div className="grid gap-6">
      <ClassroomBanner id={c.id} name={c.name} archived={archived}>
        <PageHeader
          title={
            <span className="flex flex-wrap items-center gap-2">
              {c.name}
              {archived && <Badge variant="secondary">Arşivlendi</Badge>}
              {!archived && !c.joinEnabled && <Badge variant="secondary">Katılıma kapalı</Badge>}
            </span>
          }
          description={
            viewer.role === "admin"
              ? `Öğretmen: ${c.teacherName} (${c.teacherEmail}) · Oluşturulma: ${formatDate(c.createdAt)}`
              : `Oluşturulma: ${formatDate(c.createdAt)}`
          }
          actions={
            <>
              {isOwner && (
                <Link href={`/ogretmen/siniflar/${c.id}/duzenle`} className={buttonVariants({ variant: "outline" })}>
                  <PencilIcon aria-hidden />
                  Düzenle
                </Link>
              )}
              {archived ? (
                <ActionButton action={setArchivedAction} fields={{ ...fields, archived: "false" }} variant="outline">
                  Arşivden çıkar
                </ActionButton>
              ) : (
                <ActionButton
                  action={setArchivedAction}
                  fields={{ ...fields, archived: "true" }}
                  variant="outline"
                  confirm={{
                    title: "Sınıf arşivlensin mi?",
                    description:
                      "Arşivlenen sınıfa yeni öğrenci katılamaz. Kayıtlı öğrenciler sınıfı görmeye devam eder. Daha sonra arşivden çıkarabilirsiniz.",
                    confirmLabel: "Arşivle",
                  }}
                >
                  Arşivle
                </ActionButton>
              )}
            </>
          }
        />
        {c.description && <p className="whitespace-pre-line text-sm text-muted-foreground">{c.description}</p>}
      </ClassroomBanner>

      {!archived && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <KeyRoundIcon className="size-4" aria-hidden />
              Katılım kodu
            </CardTitle>
            <CardDescription>
              {c.joinEnabled
                ? "Öğrenciler bu kodu girerek sınıfa katılır."
                : "Sınıf yeni katılımlara kapalı; kod şu an çalışmıyor."}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-3">
            <span
              className="rounded-xl bg-primary/8 px-4 py-2 font-mono text-3xl font-semibold tracking-[0.3em] text-primary ring-1 ring-primary/15"
              aria-label={`Katılım kodu: ${c.joinCode.split("").join(" ")}`}
            >
              {c.joinCode}
            </span>
            <CopyButton value={c.joinCode} />
            {isOwner && (
              <>
                <ActionButton
                  action={regenerateJoinCodeAction}
                  fields={fields}
                  variant="outline"
                  size="sm"
                  confirm={{
                    title: "Yeni kod oluşturulsun mu?",
                    description: "Eski kod hemen geçersiz olur. Zaten kayıtlı öğrenciler etkilenmez.",
                    confirmLabel: "Yeni kod oluştur",
                  }}
                >
                  Yeni kod
                </ActionButton>
                <ActionButton
                  action={setJoinEnabledAction}
                  fields={{ ...fields, joinEnabled: String(!c.joinEnabled) }}
                  variant="outline"
                  size="sm"
                >
                  {c.joinEnabled ? "Katılımı kapat" : "Katılımı aç"}
                </ActionButton>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {isOwner && (
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              <SlidersHorizontalIcon className="size-4" aria-hidden />
              Yapay zekâ kontrol merkezi
            </CardTitle>
            <CardDescription>
              Robot sohbeti, ödev ayarları, fotoğraf izinleri, kişiselleştirme, ders kaynakları, günlük kullanım
              sınırları ve tahmini maliyet tek sayfada. Öğrenme kanıtı için mini değerlendirmeler ayrı sayfadadır.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Link href={`/ogretmen/siniflar/${c.id}/kontrol`} className={buttonVariants({ size: "sm" })}>
              Kontrol merkezini aç
            </Link>
            <Link href={`/ogretmen/siniflar/${c.id}/kaynaklar`} className={buttonVariants({ size: "sm", variant: "outline" })}>
              Ders kaynakları
            </Link>
            <Link href={`/ogretmen/siniflar/${c.id}/degerlendirmeler`} className={buttonVariants({ size: "sm", variant: "outline" })}>
              Mini değerlendirmeler
            </Link>
          </CardContent>
        </Card>
      )}

      {webRobot && (
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              <BotIcon className="size-4" aria-hidden />
              Web robotu
              <Badge variant={c.aiEnabled && !archived ? "outline" : "secondary"}>
                {c.aiEnabled && !archived ? "Öğrencilere açık" : "Kapalı"}
              </Badge>
            </CardTitle>
            <CardDescription>
              Açıkken bu sınıfın öğrencileri tarayıcıdan yapay zekâ robotuyla yazarak veya sesli konuşabilir.
              Öğrenci mesajları ve yanıtlar sınıf için saklanır; ses kayıtları saklanmaz. Varsayılan olarak kapalıdır.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2">
            {isOwner && !archived && (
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
                          "Sınıftaki öğrenciler robotla konuşabilir. Her mesaj yapay zekâ servislerine gönderilir ve kullanım ücreti oluşturur; öğrenci başına günlük sınır uygulanır.",
                        confirmLabel: "Öğrencilere aç",
                      }
                }
              >
                {c.aiEnabled ? "Öğrencilere kapat" : "Öğrencilere aç"}
              </ActionButton>
            )}
            {isOwner && !archived && c.aiEnabled && (
              <ActionButton
                action={setGeneralChatAction}
                fields={{ ...fields, generalChatEnabled: String(!c.generalChatEnabled) }}
                variant="outline"
                size="sm"
              >
                {c.generalChatEnabled ? "Genel sohbeti kapat" : "Genel sohbeti aç"}
              </ActionButton>
            )}
            <Link href={`/ogretmen/siniflar/${c.id}/robot`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Önizle
            </Link>
            <p className="w-full text-xs text-muted-foreground" data-testid="general-chat-status">
              Genel sohbet: {c.generalChatEnabled ? "açık" : "kapalı (öğrenciler robotu yalnızca ödevlerde kullanır)"}
            </p>
            <div className="mt-2 grid w-full gap-2 rounded-lg border p-3 text-sm">
              <p className="font-medium">Robotun personası</p>
              <p className="text-xs text-muted-foreground">
                Genel sohbette varsayılan çalışma robotu konuşur. Bir ödevde ise robot, o ödeve bağladığınız persona
                sürümüyle konuşur; personayı ödev oluştururken ya da düzenlerken seçersiniz.
              </p>
              <div className="flex flex-wrap gap-2">
                {isOwner && !archived && (
                  <Link href={`/ogretmen/siniflar/${c.id}/odevler/yeni`} className={buttonVariants({ size: "sm" })}>
                    <PlusIcon aria-hidden />
                    Personayla ödev oluştur
                  </Link>
                )}
                {isOwner && (
                  <Link href="/ogretmen/personalar" className={buttonVariants({ variant: "outline", size: "sm" })}>
                    Personalarım
                  </Link>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <ChartColumnIcon className="size-4" aria-hidden />
            Analiz ve gizlilik
          </CardTitle>
          <CardDescription>
            Konuşmalar son mesajdan {retentionDays} gün sonra otomatik silinir
            {c.retentionDays === null ? " (platform varsayılanı)" : ""}. Konuşma metinlerine öğretmen erişimi:{" "}
            {transcripts ? "açık (yönetici açtı; her okuma denetlenir)" : "kapalı"}.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {isOwner && (
            <div>
              <Link href={`/ogretmen/siniflar/${c.id}/analiz`} className={buttonVariants({ size: "sm" })}>
                Sınıf analizini aç
              </Link>
            </div>
          )}
          {viewer.role === "admin" && (
            <ClassroomPrivacyForm
              classroomId={c.id}
              defaults={{
                transcriptAccess: c.transcriptAccess,
                transcriptAccessBasis: c.transcriptAccessBasis,
                retentionDays: c.retentionDays,
                assessmentRetentionDays: c.assessmentRetentionDays,
              }}
              defaultRetentionDays={defaultRetentionDays()}
              defaultAssessmentRetentionDays={defaultAssessmentRetentionDays()}
              gateOpen={transcriptGate}
            />
          )}
        </CardContent>
      </Card>

      {isOwner && assessments && (
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              <GraduationCapIcon className="size-4" aria-hidden />
              Ölçme sonuçları
              <Badge variant={c.personalizationEnabled && personalization ? "outline" : "secondary"}>
                Kişiselleştirme: {c.personalizationEnabled && personalization ? "açık" : "kapalı"}
              </Badge>
            </CardTitle>
            <CardDescription>
              Sınav ve ölçme sonuçlarını Excel ya da CSV ile aktarın, konu bazında inceleyin. Sonuçlar ölçme tarihinden{" "}
              {c.assessmentRetentionDays ?? defaultAssessmentRetentionDays()} gün sonra silinir.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link href={`/ogretmen/siniflar/${c.id}/olcme`} className={buttonVariants({ size: "sm" })}>
              Ölçme sonuçlarını aç
            </Link>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <ClipboardListIcon className="size-4" aria-hidden />
            Ödevler ({assignments.length})
          </CardTitle>
          <CardDescription>
            Her ödev yayımlanmış bir persona sürümüne bağlıdır. Öğrenciler yalnızca yayımlanan ödevleri görür.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {assignments.length === 0 ? (
            <p className="text-sm text-muted-foreground">Bu sınıfta henüz ödev yok.</p>
          ) : (
            <ul className="grid gap-2">
              {assignments.map((a) => {
                const label = (
                  <span className="grid gap-0.5">
                    <span className="flex flex-wrap items-center gap-2 font-medium">
                      {a.title}
                      <AssignmentStatusBadge status={a.status} />
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {SUBJECT_LABELS[a.subject as Subject] ?? a.subject} · {a.gradeLevel}. sınıf · {a.personaName} (sürüm{" "}
                      {a.personaVersionNumber}){a.dueAt ? ` · Teslim: ${formatDateTime(a.dueAt)}` : ""}
                    </span>
                  </span>
                );
                return (
                  <li key={a.id} className="rounded-lg border p-3 text-sm">
                    {isOwner ? (
                      <Link href={`/ogretmen/siniflar/${c.id}/odevler/${a.id}`} className="block hover:underline">
                        {label}
                      </Link>
                    ) : (
                      label
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {isOwner && !archived && (
            <div>
              <Link href={`/ogretmen/siniflar/${c.id}/odevler/yeni`} className={buttonVariants({ size: "sm" })}>
                <PlusIcon aria-hidden />
                Yeni ödev
              </Link>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Öğrenciler ({students.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {students.length === 0 ? (
            <p className="text-sm text-muted-foreground">Bu sınıfa henüz katılan öğrenci yok.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table stacked>
                <TableHeader>
                  <TableRow>
                    <TableHead>Ad soyad</TableHead>
                    <TableHead>E-posta</TableHead>
                    <TableHead>Katılma tarihi</TableHead>
                    <TableHead className="text-right">
                      <span className="sr-only">İşlemler</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {students.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="font-medium">
                        {viewer.role === "admin" ? (
                          <Link href={`/admin/kullanicilar/${s.id}`} className="hover:underline">
                            {s.name}
                          </Link>
                        ) : (
                          s.name
                        )}
                      </TableCell>
                      <TableCell label="E-posta">{s.email}</TableCell>
                      <TableCell label="Katılma tarihi">{formatDate(s.enrolledAt)}</TableCell>
                      <TableCell className="text-right">
                        <ActionButton
                          action={removeStudentAction}
                          fields={{ ...fields, studentId: s.id }}
                          variant="destructive"
                          size="sm"
                          confirm={{
                            title: "Öğrenci sınıftan çıkarılsın mı?",
                            description: `${s.name} bu sınıftan çıkarılacak. Öğrenci katılım koduyla tekrar katılabilir.`,
                            confirmLabel: "Çıkar",
                          }}
                        >
                          Çıkar
                        </ActionButton>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
