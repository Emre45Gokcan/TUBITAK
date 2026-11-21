import { FlaskConicalIcon, ShieldCheckIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { RunEvaluationForm } from "@/components/research/forms";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { getEvaluationDashboard } from "@/server/queries/research";

export const metadata: Metadata = { title: "Değerlendirme" };

export default function EvaluationDashboardPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <EvaluationDashboard />
    </Suspense>
  );
}

async function EvaluationDashboard() {
  const data = await getEvaluationDashboard();
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Karşılaştırmalı değerlendirme"
        description="A. Sabit pedagojik persona ve B. öğretmen denetimli uyarlanabilir ajan, aynı sentetik senaryolarda."
      />
      <Alert data-testid="research-disclaimer">
        <ShieldCheckIcon />
        <AlertDescription>
          <strong>Sentetik sonuçlar öğrencilerin daha iyi öğrendiğini kanıtlayamaz.</strong> Bu pano yalnızca uydurma öğrenciler,
          mesajlar ve kaynaklarla, sahte yapay zekâyla çalışır; gerçek öğrenci, sınıf ya da not verisi okumaz ve kimseyi araştırma
          grubuna atamaz. Gerçek bir çalışma ancak etik ve kurumsal onaydan sonra yapılabilir.
        </AlertDescription>
      </Alert>
      {!data.granted ? (
        <Card>
          <CardContent className="text-sm" data-testid="research-no-access">
            Bu panoya erişiminiz yok. Erişim, bir yöneticinin gerekçe kaydederek açık izin vermesiyle açılır.
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FlaskConicalIcon className="size-4" aria-hidden />
                Yeni çalıştırma
              </CardTitle>
              <CardDescription>Senaryo seti, tohum ve yapılandırma raporda kayıtlıdır; sonuçlar yeniden üretilebilir.</CardDescription>
            </CardHeader>
            <CardContent>
              <RunEvaluationForm experiments={data.experiments.map(({ id, title, description, seed, repetitions }) => ({ id, title, description, seed, repetitions }))} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Çalıştırmalar</CardTitle>
              <CardDescription>Son 50 çalıştırma. Hepsi sentetiktir ve resmî notlardan ya da öğrenci kayıtlarından ayrı saklanır.</CardDescription>
            </CardHeader>
            <CardContent className="text-sm">
              {data.runs.length === 0 ? (
                <p className="text-muted-foreground">Henüz çalıştırma yok.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left" data-testid="evaluation-runs">
                    <thead className="text-xs text-muted-foreground">
                      <tr>
                        <th className="py-1 pr-3 font-medium">Tarih</th>
                        <th className="py-1 pr-3 font-medium">Deney</th>
                        <th className="py-1 pr-3 font-medium">Tohum / tekrar</th>
                        <th className="py-1 pr-3 font-medium">Senaryo seti</th>
                        <th className="py-1 pr-3 font-medium">Yapılandırma</th>
                        <th className="py-1 font-medium">Çalıştıran</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.runs.map((r) => (
                        <tr key={r.id} className="border-t">
                          <td className="py-1.5 pr-3">
                            <Link href={`/arastirma/${r.id}`} className="underline">
                              {formatDateTime(r.createdAt)}
                            </Link>
                          </td>
                          <td className="py-1.5 pr-3">
                            {r.title} ({r.experimentId})
                          </td>
                          <td className="py-1.5 pr-3 tabular-nums">
                            {r.seed} / {r.repetitions}
                          </td>
                          <td className="py-1.5 pr-3">{r.scenarioSetVersion}</td>
                          <td className="py-1.5 pr-3 font-mono text-xs">{r.configHash.slice(0, 12)}</td>
                          <td className="py-1.5">{r.createdBy ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
