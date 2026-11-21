import { LifeBuoyIcon, ShieldAlertIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { SafeguardingSettingsForm } from "@/components/safeguarding/forms";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { SAFEGUARDING_CATEGORY_LABELS, SAFEGUARDING_OUTCOME_LABELS, type SafeguardingCategory, type SafeguardingOutcome } from "@/lib/safeguarding";
import { getSafeguardingAdministration } from "@/server/queries/safeguarding";

export const metadata: Metadata = { title: "Öğrenci güvenliği" };

export default function SafeguardingPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Safeguarding />
    </Suspense>
  );
}

async function Safeguarding() {
  const data = await getSafeguardingAdministration();
  return (
    <div className="grid gap-6">
      <PageHeader title="Öğrenci güvenliği" description="Riskli mesajlar için güvenli yanıtlar ve okulun onaylı inceleme prosedürü." />
      <Alert>
        <LifeBuoyIcon />
        <AlertDescription>
          Web robotu, kendine zarar verme, şiddet/istismar, başkasına zarar verme ve yoğun sıkıntı ifade eden sabit kalıpları
          tanır. Eşleşen mesajda yapay zekâ çağrılmaz; öğrenci sabit, önceden yazılmış bir yanıtla güvendiği bir yetişkine ve
          acil durumda 112&apos;ye yönlendirilir. Bu bir güvenlik ağıdır, tanı değildir: bazı mesajları kaçırabilir, bazen zararsız
          bir mesajla eşleşebilir. Platform kimseye otomatik bildirim göndermez.
        </AlertDescription>
      </Alert>
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <ShieldAlertIcon className="size-4" aria-hidden />
            Ayarlar
            <Badge variant={data.settings.review.enabled ? "outline" : "secondary"} data-testid="safeguarding-review-status">
              İnsan incelemesi: {data.settings.review.enabled ? "açık" : "kapalı"}
            </Badge>
          </CardTitle>
          <CardDescription>
            İnsan incelemesi, okul onaylı bir prosedür kaydedip en az bir sorumlu belirleyene kadar kapalıdır. Prosedür:{" "}
            <code>Docs/safeguarding.md</code>.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <SafeguardingSettingsForm settings={data.settings} admins={data.admins} />
        </CardContent>
      </Card>
      <Card data-testid="safeguarding-events">
        <CardHeader>
          <CardTitle>İnceleme bekleyen kayıtlar</CardTitle>
          <CardDescription>
            Yalnızca belirlenen sorumlular görür. Kayıtlar yalnızca kategoriyi tutar; mesaj, her açılışı denetim kaydına yazılarak
            görüntülenir. Konuşmayla birlikte saklama süresi (varsayılan {data.retentionDays} gün) dolunca silinir.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm">
          {!data.reviewer ? (
            <p className="text-muted-foreground" data-testid="safeguarding-not-reviewer">
              {data.settings.review.enabled ? "Bu kayıtları yalnızca okulun belirlediği sorumlular görebilir." : "İnsan incelemesi kapalı; kayıt tutulmuyor."}
            </p>
          ) : data.events.length === 0 ? (
            <p className="text-muted-foreground">Kayıt yok.</p>
          ) : (
            <ul className="grid gap-2">
              {data.events.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2" data-testid="safeguarding-event">
                  <span>
                    {formatDateTime(e.createdAt)} · {e.classroomName} · {e.studentName} ·{" "}
                    {SAFEGUARDING_CATEGORY_LABELS[e.category as SafeguardingCategory] ?? e.category}
                  </span>
                  <span className="flex items-center gap-2">
                    <Badge variant={e.status === "open" ? "destructive" : "secondary"}>
                      {e.status === "open" ? "Açık" : (SAFEGUARDING_OUTCOME_LABELS[e.outcome as SafeguardingOutcome] ?? "İncelendi")}
                    </Badge>
                    <Link href={`/admin/guvenlik/${e.id}`} className="underline">
                      İncele
                    </Link>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
