import { ArrowDownIcon, ArrowUpIcon, SparklesIcon, TriangleAlertIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/action-button";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { AiDraftForm, QuizItemForm, QuizMetaForm } from "@/components/quizzes/forms";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime } from "@/lib/format";
import { SUBJECT_LABELS, type Subject } from "@/lib/persona";
import {
  QUIZ_ITEM_TYPE_LABELS,
  QUIZ_STATUS_LABELS,
  RELEASE_MODE_LABELS,
  REVIEW_POLICY_LABELS,
  contentMaxScore,
  formatScore,
  itemFormValues,
  itemMaxScore,
  quizMetaFormValues,
} from "@/lib/quiz";
import {
  approveQuizItemAction,
  deleteQuizItemAction,
  moveQuizItemAction,
  publishQuizAction,
  setQuizArchivedAction,
  setQuizResultsReleasedAction,
  updateQuizMetaAction,
} from "@/server/actions/quizzes";
import { getTeacherQuiz } from "@/server/queries/quizzes";

export const metadata: Metadata = { title: "Mini değerlendirme" };

type Params = PageProps<"/ogretmen/siniflar/[id]/degerlendirmeler/[degerlendirmeId]">;

const EVENT_LABELS: Record<string, string> = {
  "quiz.create": "Oluşturuldu",
  "quiz.update": "Taslak değişti",
  "quiz.ai_draft": "Yapay zekâdan taslak soru istendi",
  "quiz.publish": "Yayımlandı",
  "quiz.archive": "Arşivlendi",
  "quiz.restore": "Arşivden çıkarıldı",
  "quiz.results_released": "Sonuçlar öğrencilere açıldı",
  "quiz.results_hidden": "Sonuçlar gizlendi",
};

export default function QuizPage({ params }: Params) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Quiz params={params} />
    </Suspense>
  );
}

async function Quiz({ params }: Pick<Params, "params">) {
  const { id, degerlendirmeId } = await params;
  const data = await getTeacherQuiz(id, degerlendirmeId);
  const { quiz: q, classroom } = data;
  const draft = q.draft;
  const base = `/ogretmen/siniflar/${classroom.id}/degerlendirmeler/${q.id}`;
  const archived = q.status === "archived";
  const editable = !archived && data.gates.enabled;
  const fields = { quizId: q.id, revision: String(q.draftRevision) };
  const canPublish = editable && !classroom.archivedAt && data.problems.length === 0 && (q.unpublishedChanges || !q.currentVersionId);
  const settings = data.currentVersion?.content.settings ?? draft.settings;

  return (
    <div className="grid gap-6">
      <Link href={`/ogretmen/siniflar/${classroom.id}/degerlendirmeler`} className="text-sm text-muted-foreground hover:underline">
        ← Mini değerlendirmeler · {classroom.name}
      </Link>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {draft.title}
            <Badge variant={q.status === "published" ? "outline" : "secondary"} data-testid="quiz-status">
              {QUIZ_STATUS_LABELS[q.status]}
              {data.currentVersion ? ` · sürüm ${data.currentVersion.version}` : ""}
            </Badge>
          </span>
        }
        description={`${SUBJECT_LABELS[draft.subject as Subject] ?? draft.subject} · ${draft.gradeLevel}. sınıf · ${draft.topic} · ${draft.items.length} soru, ${formatScore(contentMaxScore(draft))} puan`}
        actions={
          <>
            <Link href={`${base}/onizle`} className={buttonVariants({ variant: "outline" })}>
              Öğrenci gibi önizle
            </Link>
            {canPublish && (
              <ActionButton
                action={publishQuizAction}
                fields={fields}
                confirm={{
                  title: q.currentVersionId ? "Yeni sürüm yayımlansın mı?" : "Yayımlansın mı?",
                  description: q.currentVersionId
                    ? "Öğrenciler bundan sonra yeni sürümü yanıtlar. Önceki denemeler kendi sürümleriyle saklanır ve değişmez."
                    : "Sınıftaki öğrenciler değerlendirmeyi görür ve yanıtlayabilir.",
                  confirmLabel: "Yayımla",
                }}
              >
                {q.currentVersionId ? "Değişiklikleri yayımla" : "Yayımla"}
              </ActionButton>
            )}
            {settings.releaseMode === "manual" && q.currentVersionId && (
              <ActionButton
                action={setQuizResultsReleasedAction}
                fields={{ quizId: q.id, released: q.resultsReleasedAt ? "false" : "true" }}
                variant="outline"
              >
                {q.resultsReleasedAt ? "Sonuçları gizle" : "Sonuçları öğrencilere aç"}
              </ActionButton>
            )}
            <ActionButton
              action={setQuizArchivedAction}
              fields={{ quizId: q.id, archived: archived ? "false" : "true" }}
              variant="outline"
              confirm={
                archived
                  ? undefined
                  : { title: "Arşivlensin mi?", description: "Öğrenciler yeni deneme yapamaz. Gönderilmiş yanıtlar ve sonuçlar saklanır.", confirmLabel: "Arşivle" }
              }
            >
              {archived ? "Arşivden çıkar" : "Arşivle"}
            </ActionButton>
          </>
        }
      />

      {data.problems.length > 0 && !archived && (
        <Alert data-testid="publish-problems">
          <TriangleAlertIcon />
          <AlertDescription>
            Yayımlamadan önce: {data.problems.join(" ")}
          </AlertDescription>
        </Alert>
      )}
      {q.unpublishedChanges && q.currentVersionId && data.problems.length === 0 && (
        <p className="text-sm text-muted-foreground" data-testid="unpublished-changes">
          Yayımlanmamış değişiklikler var. Öğrenciler şu an sürüm {data.currentVersion?.version} görüyor.
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Bilgiler ve ayarlar</CardTitle>
          <CardDescription>
            Şu an öğrencilere uygulanan: {settings.maxAttempts} deneme hakkı · {RELEASE_MODE_LABELS[settings.releaseMode]} ·{" "}
            {REVIEW_POLICY_LABELS[settings.reviewPolicy]}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {editable ? (
            <QuizMetaForm
              key={q.draftRevision}
              action={updateQuizMetaAction.bind(null, q.id, q.draftRevision)}
              defaults={quizMetaFormValues(draft, q.assignmentId)}
              assignments={data.assignments.filter((a) => !a.archivedAt || a.id === q.assignmentId).map((a) => ({ id: a.id, title: a.title }))}
              submitLabel="Bilgileri kaydet"
            />
          ) : (
            <p className="text-sm">{draft.learningObjective}</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Sorular ({draft.items.length})</CardTitle>
          <CardDescription>
            Cevap anahtarları, ölçüt puanları ve örnek yanıtlar yalnızca sunucuda ve bu sayfada durur; öğrencilere gönderilmez.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <ol className="grid gap-3" data-testid="quiz-items">
            {draft.items.map((item, index) => (
              <li key={item.id} className="grid gap-2 rounded-lg border p-3 text-sm" data-testid={`quiz-item-${index + 1}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <strong>{index + 1}.</strong>
                  <Badge variant="outline">{QUIZ_ITEM_TYPE_LABELS[item.type]}</Badge>
                  <span className="text-muted-foreground">{formatScore(itemMaxScore(item))} puan</span>
                  {item.aiDraft && (
                    <Badge variant="secondary" data-testid="ai-draft-badge">
                      <SparklesIcon aria-hidden />
                      Yapay zekâ taslağı · onayınızı bekliyor
                    </Badge>
                  )}
                </div>
                <p className="whitespace-pre-line">{item.prompt}</p>
                {item.type === "multiple_choice" ? (
                  <ul className="grid gap-0.5">
                    {item.options.map((o) => (
                      <li key={o.id} className={o.id === item.correctOptionId ? "font-medium" : "text-muted-foreground"}>
                        {o.id === item.correctOptionId ? "✓ " : "· "}
                        {o.text}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="grid gap-1">
                    <ul className="grid gap-0.5">
                      {item.criteria.map((c, i) => (
                        <li key={i}>
                          {formatScore(c.points)} puan · {c.description}
                        </li>
                      ))}
                    </ul>
                    <p className="text-xs text-muted-foreground">
                      Ölçütler öğrencilere {item.criteriaVisible ? "(puansız) gösterilir" : "gösterilmez"}.
                      {item.modelAnswer ? ` Örnek yanıt: ${item.modelAnswer}` : ""}
                    </p>
                  </div>
                )}
                {editable && (
                  <div className="flex flex-wrap gap-2">
                    {item.aiDraft && (
                      <ActionButton action={approveQuizItemAction} fields={{ ...fields, itemId: item.id }} size="sm">
                        Taslağı onayla
                      </ActionButton>
                    )}
                    <ActionButton action={moveQuizItemAction} fields={{ ...fields, itemId: item.id, direction: "up" }} size="sm" variant="ghost">
                      <ArrowUpIcon aria-hidden />
                      <span className="sr-only">Yukarı taşı</span>
                    </ActionButton>
                    <ActionButton action={moveQuizItemAction} fields={{ ...fields, itemId: item.id, direction: "down" }} size="sm" variant="ghost">
                      <ArrowDownIcon aria-hidden />
                      <span className="sr-only">Aşağı taşı</span>
                    </ActionButton>
                    <ActionButton
                      action={deleteQuizItemAction}
                      fields={{ ...fields, itemId: item.id }}
                      size="sm"
                      variant="outline"
                      confirm={{ title: "Soru silinsin mi?", description: "Yalnızca taslaktan silinir; yayımlanmış sürümler değişmez.", confirmLabel: "Sil" }}
                    >
                      Sil
                    </ActionButton>
                  </div>
                )}
                {editable && (
                  <details>
                    <summary className="cursor-pointer text-xs text-muted-foreground">Düzenle{item.aiDraft ? " (kaydetmek onay sayılır)" : ""}</summary>
                    <div className="mt-2">
                      <QuizItemForm key={`${item.id}-${q.draftRevision}`} quizId={q.id} revision={q.draftRevision} itemId={item.id} values={itemFormValues(item)} submitLabel="Soruyu kaydet" />
                    </div>
                  </details>
                )}
              </li>
            ))}
          </ol>
          {editable && (
            <div className="grid gap-2 rounded-lg border border-dashed p-3">
              <h3 className="text-sm font-medium">Soru ekle</h3>
              <QuizItemForm key={`new-${q.draftRevision}`} quizId={q.id} revision={q.draftRevision} values={itemFormValues(null)} submitLabel="Soruyu ekle" />
            </div>
          )}
        </CardContent>
      </Card>

      {editable && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <SparklesIcon className="size-4" aria-hidden />
              Yapay zekâ ile taslak soru
            </CardTitle>
            <CardDescription>
              {data.gates.ai
                ? "Konu ve öğrenme hedefine göre taslak sorular ve ölçütler önerilir. Taslaklar onaylanana kadar yayımlanamaz; her birini inceleyip düzeltin. Öğrenci bilgisi gönderilmez."
                : "Yapay zekâ yardımı bu ortamda kapalı."}
            </CardDescription>
          </CardHeader>
          {data.gates.ai && (
            <CardContent>
              <AiDraftForm key={q.draftRevision} quizId={q.id} revision={q.draftRevision} />
            </CardContent>
          )}
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Gönderimler ({data.attempts.length})</CardTitle>
          <CardDescription>
            Çoktan seçmeli puanlar ölçülür (otomatik). Yazılı yanıtlar sizin onayınızı bekler; yapay zekâ önerileri yalnızca
            inceleme sayfasında, öneri olarak görünür. Yalnızca sınıfa şu an kayıtlı öğrencilerin gönderimleri gösterilir;
            ayrılan öğrencilerin kayıtları saklama süresi ve silme talepleri kapsamında kalır.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {data.attempts.length === 0 ? (
            <p className="text-sm text-muted-foreground">Henüz gönderim yok.</p>
          ) : (
            <Table data-testid="quiz-attempts">
              <TableHeader>
                <TableRow>
                  <TableHead>Öğrenci</TableHead>
                  <TableHead>Deneme</TableHead>
                  <TableHead>Durum</TableHead>
                  <TableHead className="text-right">Puan</TableHead>
                  <TableHead>Gönderildi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.attempts.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell>
                      <Link href={`${base}/denemeler/${a.id}`} className="underline underline-offset-2">
                        {a.studentName}
                      </Link>
                    </TableCell>
                    <TableCell>{a.attemptNumber}</TableCell>
                    <TableCell>
                      {a.status === "scored" ? <Badge variant="outline">Puanlandı</Badge> : <Badge variant="secondary">İnceleme bekliyor</Badge>}
                      {a.aiPending > 0 && <span className="ml-1 text-xs text-muted-foreground">({a.aiPending} yapay zekâ önerisi onay bekliyor)</span>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {a.finalScore === null ? `${formatScore(a.autoScore)}+?` : formatScore(a.finalScore)} / {formatScore(a.maxScore)}
                    </TableCell>
                    <TableCell className="text-xs">{formatDateTime(a.submittedAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {data.currentVersion && data.statistics && (
        <Card>
          <CardHeader>
            <CardTitle>Soru analizi (sürüm {data.currentVersion.version})</CardTitle>
            <CardDescription>
              Ölçülen sonuçlardan hesaplanır, yapay zekâ kullanılmaz. Bir soru için en az {data.rules.classMinStudents} öğrencinin
              yanıtı yoksa sınıf geneli gösterilmez.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="grid gap-2 text-sm" data-testid="item-statistics">
              {data.statistics.map((s, index) => {
                const item = data.currentVersion!.content.items.find((i) => i.id === s.itemId)!;
                return (
                  <li key={s.itemId}>
                    <strong>{index + 1}.</strong> {s.students} öğrenci ·{" "}
                    {s.stats === null
                      ? "gösterilmiyor (yeterli öğrenci yok)"
                      : s.stats.kind === "choice"
                        ? `doğru yanıt oranı %${s.stats.correctShare.toLocaleString("tr-TR")} · seçimler: ${
                            item.type === "multiple_choice"
                              ? item.options.map((o, i) => `${String.fromCharCode(65 + i)}=${s.stats!.kind === "choice" ? s.stats!.choices[o.id] : 0}`).join(", ")
                              : ""
                          }${s.stats.blank ? `, boş=${s.stats.blank}` : ""}`
                        : `onaylı ortalama ${s.stats.averageScore === null ? "—" : formatScore(s.stats.averageScore)} / ${formatScore(s.stats.maxScore)} (${s.stats.scored} puanlı yanıt)`}
                  </li>
                );
              })}
            </ol>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Sürümler ve değişiklik kaydı</CardTitle>
          <CardDescription>Yayımlanan her sürüm değişmez; denemeler yanıtlandıkları sürüme bağlıdır.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm">
          <ul className="grid gap-1" data-testid="quiz-versions">
            {data.versions.map((v) => (
              <li key={v.id}>
                Sürüm {v.version} · {v.items} soru · {formatDateTime(v.createdAt)}
                {v.id === q.currentVersionId ? " · öğrencilerin gördüğü" : ""}
              </li>
            ))}
            {data.versions.length === 0 && <li className="text-muted-foreground">Henüz yayımlanmadı.</li>}
          </ul>
          <ol className="grid gap-1">
            {data.events.map((e) => (
              <li key={e.id} className="flex flex-wrap justify-between gap-2 border-b pb-1 last:border-0">
                <span>
                  {EVENT_LABELS[e.action] ?? e.action}
                  {typeof e.details.version === "number" ? ` (sürüm ${e.details.version})` : ""}
                </span>
                <span className="text-xs text-muted-foreground">{formatDateTime(e.createdAt)}</span>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}
