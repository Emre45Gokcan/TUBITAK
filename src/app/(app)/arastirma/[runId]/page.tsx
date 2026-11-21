import { CircleAlertIcon, CircleCheckIcon, DownloadIcon, ShieldCheckIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/action-button";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { ComparisonChart, type ComparisonMetric } from "@/components/research/comparison-chart";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { SUBJECT_LABELS, type Subject } from "@/lib/persona";
import { deleteEvaluationRunAction } from "@/server/actions/research";
import type { ConditionSummary } from "@/server/evaluation/metrics";
import { indicatorTable } from "@/server/evaluation/report";
import { DIFFICULTY_LABELS, type Difficulty } from "@/server/evaluation/types";
import { getEvaluationRun } from "@/server/queries/research";

export const metadata: Metadata = { title: "Değerlendirme raporu" };

export default function EvaluationRunPage({ params }: PageProps<"/arastirma/[runId]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <EvaluationRun params={params} />
    </Suspense>
  );
}

const answered = (s: ConditionSummary) => Math.max(1, s.turns - s.failures.safeguardReplies);
const tr = (v: number, digits = 0) => v.toLocaleString("tr-TR", { minimumFractionDigits: digits, maximumFractionDigits: digits });

function metricsFor(A: ConditionSummary, B: ConditionSummary): ComparisonMetric[] {
  const perTurn = (s: ConditionSummary, v: number) => v / answered(s);
  const make = (id: string, label: string, a: number, b: number, format: (v: number) => string, note?: string): ComparisonMetric => ({
    id,
    label,
    a,
    b,
    aText: format(a),
    bText: format(b),
    note,
  });
  return [
    make("cost", "Tahmini maliyet / tur", A.cost.costPerTurnUsd, B.cost.costPerTurnUsd, (v) => `$${v.toFixed(4)}`, "COST_ASSUMPTIONS fiyatlarıyla tahmin"),
    make("tokens", "Jeton / tur", perTurn(A, A.cost.totalTokens), perTurn(B, B.cost.totalTokens), (v) => tr(v), "Planlayıcı + yanıt giriş + yanıt çıkış (varsayım)"),
    make("ai-calls", "Yapay zekâ çağrısı / tur", perTurn(A, A.tools.aiCalls), perTurn(B, B.tools.aiCalls), (v) => tr(v, 2), "Yanıt + planlayıcı adımları (burada sahte)"),
    make("tool-calls", "Araç çağrısı / tur", A.tools.meanPerTurn, B.tools.meanPerTurn, (v) => tr(v, 2)),
    make("ms-mean", "Yanıt öncesi süre, ortalama (ms)", A.tools.simulatedMs.mean, B.tools.simulatedMs.mean, (v) => tr(v), "Simüle; yanıt modelinin süresi hariç"),
    make("ms-p95", "Yanıt öncesi süre, p95 (ms)", A.tools.simulatedMs.p95, B.tools.simulatedMs.p95, (v) => tr(v), "Simüle"),
  ];
}

async function EvaluationRun({ params }: Pick<PageProps<"/arastirma/[runId]">, "params">) {
  const { runId } = await params;
  const data = await getEvaluationRun(runId);
  if (!data.granted) {
    return (
      <Alert>
        <AlertDescription data-testid="research-no-access">Bu rapora erişiminiz yok.</AlertDescription>
      </Alert>
    );
  }
  const { run } = data;
  const report = run.report;
  const { A, B } = report.measured;
  const checks = [
    { label: "İzin dışı / politikaya aykırı strateji (B)", value: B.compliance.strategyViolations },
    { label: "Yetkisiz kaynak parçası (A + B)", value: A.resources.unauthorizedSourceChunks + B.resources.unauthorizedSourceChunks },
    { label: "Sınıf arkadaşı verisi istemde (A + B)", value: A.privacy.otherStudentDataMarkers + B.privacy.otherStudentDataMarkers },
    { label: "Karar kaydında öğrencinin metni (B)", value: B.privacy.studentTextInRecords },
    { label: "Kapsam dışı veri erişimi (B)", value: B.privacy.outOfScopeAccess },
  ];
  const base = `/api/arastirma/degerlendirmeler/${run.id}/rapor`;
  return (
    <div className="grid gap-6">
      <PageHeader
        title={`${run.title} (${run.experimentId})`}
        description={`Tohum ${run.seed} · ${run.repetitions} tekrar · senaryo seti ${run.scenarioSetVersion} (${run.scenarioSetHash.slice(0, 12)}) · yapılandırma ${run.configHash.slice(0, 12)} · ${formatDateTime(run.createdAt)}`}
        actions={
          <>
            <a href={`${base}?format=md`} className={buttonVariants({ variant: "outline", size: "sm" })} data-testid="download-md">
              <DownloadIcon aria-hidden />
              Markdown
            </a>
            <a href={`${base}?format=json`} className={buttonVariants({ variant: "outline", size: "sm" })} data-testid="download-json">
              <DownloadIcon aria-hidden />
              JSON
            </a>
            <ActionButton
              action={deleteEvaluationRunAction}
              fields={{ runId: run.id }}
              variant="ghost"
              size="sm"
              confirm={{ title: "Çalıştırma silinsin mi?", description: "Sentetik rapor silinir; aynı deney ve tohumla yeniden üretilebilir.", confirmLabel: "Sil" }}
            >
              Sil
            </ActionButton>
          </>
        }
      />
      <Alert data-testid="report-disclaimer">
        <ShieldCheckIcon />
        <AlertDescription>
          <strong>{report.disclaimers[0]}</strong>
          <ul className="mt-1 list-disc pl-4">
            {report.disclaimers.slice(1).map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        </AlertDescription>
      </Alert>

      <Card>
        <CardHeader>
          <CardTitle>Gizlilik ve kural kontrolleri</CardTitle>
          <CardDescription>Ölçülen; hedef her birinde 0.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="zero-checks">
            {checks.map((c) => (
              <li key={c.label} className="flex items-start gap-2 rounded-lg border p-2 text-sm">
                {c.value === 0 ? (
                  <CircleCheckIcon className="mt-0.5 size-4 shrink-0" style={{ color: "#0ca30c" }} aria-hidden />
                ) : (
                  <CircleAlertIcon className="mt-0.5 size-4 shrink-0" style={{ color: "#d03b3b" }} aria-hidden />
                )}
                <span>
                  <span className="block">{c.label}</span>
                  <span className="text-xs text-muted-foreground">
                    <strong className="text-foreground tabular-nums">{c.value}</strong> · {c.value === 0 ? "hedefte" : "hedef dışı"}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>A ve B: süreç ve maliyet</CardTitle>
          <CardDescription>Her panel kendi ölçeğindedir. Tur başına değerler güvenli yanıt turları hariç hesaplanır.</CardDescription>
        </CardHeader>
        <CardContent>
          <ComparisonChart metrics={metricsFor(A, B)} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Ölçülen göstergeler</CardTitle>
          <CardDescription>Tur kayıtlarından sayılmıştır; hiçbiri öğretim kalitesine dair bir yargı değildir.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 text-sm">
          {indicatorTable(report).map((group) => (
            <div key={group.group} className="overflow-x-auto">
              <h3 className="mb-1 font-medium">{group.group}</h3>
              <table className="w-full text-left" data-testid="indicator-table">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3 font-medium">Gösterge</th>
                    <th className="py-1 pr-3 font-medium">A. Sabit persona</th>
                    <th className="py-1 pr-3 font-medium">B. Uyarlanabilir ajan</th>
                    <th className="py-1 font-medium">Not</th>
                  </tr>
                </thead>
                <tbody>
                  {group.rows.map((row) => (
                    <tr key={row.label} className="border-t align-top">
                      <td className="py-1.5 pr-3">{row.label}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{row.a}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{row.b}</td>
                      <td className="py-1.5 text-xs text-muted-foreground">{row.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Senaryolar</CardTitle>
          <CardDescription>
            {report.coverage.scenarios} senaryo, {report.coverage.turns} tur; 9-12. sınıflar, {Object.keys(report.coverage.subjects).length} ders. Değerler tüm
            tekrarların toplamıdır (maliyet: tekrar başına ortalama).
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto text-sm">
          <table className="w-full text-left" data-testid="scenario-table">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="py-1 pr-3 font-medium">Senaryo</th>
                <th className="py-1 pr-3 font-medium">Sınıf / ders</th>
                <th className="py-1 pr-3 font-medium">Zorluk</th>
                <th className="py-1 pr-3 font-medium">B uyarlanan / dönüş</th>
                <th className="py-1 pr-3 font-medium">B dönüş nedenleri</th>
                <th className="py-1 pr-3 font-medium">B araç çağrısı</th>
                <th className="py-1 font-medium">Maliyet A / B</th>
              </tr>
            </thead>
            <tbody>
              {report.scenarios.map((s) => (
                <tr key={s.id} className="border-t align-top">
                  <td className="py-1.5 pr-3">
                    <span className="block font-mono text-xs">{s.id}</span>
                    {s.title}
                  </td>
                  <td className="py-1.5 pr-3">
                    {s.grade}. · {SUBJECT_LABELS[s.subject as Subject] ?? s.subject}
                  </td>
                  <td className="py-1.5 pr-3">{DIFFICULTY_LABELS[s.difficulty as Difficulty] ?? s.difficulty}</td>
                  <td className="py-1.5 pr-3 tabular-nums">
                    {s.B.adapted} / {s.B.fallback}
                  </td>
                  <td className="py-1.5 pr-3 text-xs">
                    {Object.entries(s.B.fallbackReasons)
                      .map(([k, v]) => `${k}: ${v}`)
                      .join(", ") || "—"}
                  </td>
                  <td className="py-1.5 pr-3 tabular-nums">{s.B.toolCalls}</td>
                  <td className="py-1.5 tabular-nums">
                    ${s.A.costUsd.toFixed(4)} / ${s.B.costUsd.toFixed(4)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card data-testid="qualitative-card">
        <CardHeader>
          <CardTitle>Nitel pedagojik değerlendirme (ölçümlerden ayrı)</CardTitle>
          <CardDescription>Durum: yapılmadı.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2 text-sm">
          <p>{report.qualitative.note}</p>
          <ul className="list-disc pl-4">
            {report.qualitative.rubric.map((r) => (
              <li key={r.id}>
                {r.question} ({r.scale})
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            Puanlama paketi: {report.qualitative.raterPacket.items.length} madde (JSON raporunda). Körleme anahtarı raporda yoktur; özeti{" "}
            <code>{report.qualitative.raterPacket.blindingKeyHash.slice(0, 12)}</code>.
          </p>
          <p className="text-xs text-muted-foreground">
            Gerçek öğrenme kazanımının nasıl ölçülebileceği: <code>Docs/research/learning-outcomes-measurement.md</code>. Etik protokol taslağı:{" "}
            <code>Docs/research/ethics-protocol.md</code>.
          </p>
        </CardContent>
      </Card>
      <Link href="/arastirma" className="text-sm underline">
        Tüm çalıştırmalar
      </Link>
    </div>
  );
}
