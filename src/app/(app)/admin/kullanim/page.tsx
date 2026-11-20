import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/action-button";
import { PlatformPolicyForm } from "@/components/control-center/forms";
import { RejectUsageRequestForm } from "@/components/control-center/reject-request-form";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { HARD_MAX, USAGE_LIMIT_LABELS, type UsageLimitKey, formatUsd } from "@/lib/usage";
import { resolveUsageLimitRequestAction } from "@/server/actions/control-center";
import { getUsageAdministration } from "@/server/queries/control-center";

export const metadata: Metadata = { title: "Kullanım ve sınırlar" };

const STATUS = { pending: "Bekliyor", approved: "Onaylandı", rejected: "Reddedildi" } as const;

export default function UsageAdminPage() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Kullanım ve sınırlar"
        description="Web robotunun platform genelindeki günlük sınırları, öğretmenlerin sınır artışı talepleri ve son 30 günün kullanımı."
      />
      <Suspense fallback={<PageSkeleton />}>
        <UsageAdmin />
      </Suspense>
    </div>
  );
}

async function UsageAdmin() {
  const { policy, requests, month } = await getUsageAdministration();
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Son 30 gün</CardTitle>
          <CardDescription>
            Sayılar ölçülür. Maliyet, doğrulanmamış liste fiyatı varsayımlarıyla yapılan bir tahmindir ve sağlayıcı
            faturası değildir.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4" data-testid="platform-usage">
            <div>
              <dt className="text-xs text-muted-foreground">Öğrenci mesajı</dt>
              <dd className="text-xl font-semibold tabular-nums">{month.student.turns}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Önizleme mesajı</dt>
              <dd className="text-xl font-semibold tabular-nums">{month.preview.turns}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Fotoğraflı / sesli</dt>
              <dd className="text-xl font-semibold tabular-nums">
                {month.student.images + month.preview.images} / {month.student.voice + month.preview.voice}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Tahmini maliyet (doğrulanmamış)</dt>
              <dd className="text-xl font-semibold tabular-nums">~{formatUsd(month.student.estimatedCost + month.preview.estimatedCost + month.assessment.estimatedCost + month.agent.estimatedCost)}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Sınır artışı talepleri</CardTitle>
          <CardDescription>Onaylanan değerler platform üst sınırıyla kırpılır. Gerekçeler öğretmene gösterilir.</CardDescription>
        </CardHeader>
        <CardContent>
          {requests.length === 0 ? (
            <p className="text-sm text-muted-foreground">Talep yok.</p>
          ) : (
            <ul className="grid gap-3" data-testid="usage-requests">
              {requests.map((r) => (
                <li key={r.id} className="grid gap-2 rounded-lg border p-3 text-sm">
                  <p className="flex flex-wrap items-center gap-2">
                    <Badge variant={r.status === "pending" ? "secondary" : "outline"}>{STATUS[r.status]}</Badge>
                    <Link href={`/admin/siniflar/${r.classroomId}`} className="font-medium underline underline-offset-2">
                      {r.classroomName}
                    </Link>
                    <span className="text-muted-foreground">
                      {r.teacherName} · {formatDateTime(r.createdAt)}
                    </span>
                  </p>
                  <ul className="grid gap-0.5 text-xs">
                    {Object.entries(r.requested).map(([key, value]) => (
                      <li key={key}>
                        {USAGE_LIMIT_LABELS[key as UsageLimitKey]}: {r.effective[key as UsageLimitKey]} → <strong>{value}</strong>{" "}
                        (üst sınır {policy.ceilings[key as UsageLimitKey]})
                      </li>
                    ))}
                  </ul>
                  <p className="text-muted-foreground">Gerekçe: {r.reason}</p>
                  {r.resolution && <p className="text-xs">Yanıt: {r.resolution}</p>}
                  {r.status === "pending" && (
                    <div className="flex flex-wrap items-start gap-4">
                      <ActionButton action={resolveUsageLimitRequestAction} fields={{ requestId: r.id, decision: "approve" }} size="sm">
                        Onayla
                      </ActionButton>
                      <RejectUsageRequestForm requestId={r.id} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Platform politikası</CardTitle>
          <CardDescription>
            Varsayılan, öğretmenin kendi başına verebileceği en yüksek değerdir; üst sınır, onayla bile aşılamaz. Üst
            sınırlar koddaki mutlak sınırları geçemez (öğrenci başına değerler, kişi başı platform sınırlarıyla aynıdır).
            Değişiklikler hemen tüm sınıflara uygulanır ve denetim kaydına yazılır.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PlatformPolicyForm policy={policy} hardMax={HARD_MAX} />
        </CardContent>
      </Card>
    </>
  );
}
