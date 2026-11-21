import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { SafeguardingReviewForm } from "@/components/safeguarding/forms";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { SAFEGUARDING_CATEGORY_LABELS, SAFEGUARDING_OUTCOME_LABELS, type SafeguardingCategory, type SafeguardingOutcome } from "@/lib/safeguarding";
import { getSafeguardingEvent } from "@/server/queries/safeguarding";

export const metadata: Metadata = { title: "Güvenlik kaydı" };

export default function SafeguardingEventPage({ params }: PageProps<"/admin/guvenlik/[olayId]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <SafeguardingEvent params={params} />
    </Suspense>
  );
}

async function SafeguardingEvent({ params }: Pick<PageProps<"/admin/guvenlik/[olayId]">, "params">) {
  const { olayId } = await params;
  const data = await getSafeguardingEvent(olayId);
  if (!data.allowed) {
    return (
      <div className="grid gap-6">
        <PageHeader title="Güvenlik kaydı" />
        <Alert>
          <AlertDescription data-testid="safeguarding-forbidden">Bu kaydı yalnızca okulun belirlediği sorumlular, inceleme açıkken görebilir.</AlertDescription>
        </Alert>
      </div>
    );
  }
  const e = data.event;
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Güvenlik kaydı"
        description={`${e.classroomName} · ${e.studentName} · ${SAFEGUARDING_CATEGORY_LABELS[e.category as SafeguardingCategory] ?? e.category} · ${formatDateTime(e.createdAt)}`}
      />
      <Card>
        <CardHeader>
          <CardTitle>İşaretlenen mesaj</CardTitle>
          <CardDescription>
            Yalnızca bu mesaj ve verilen sabit yanıt gösterilir; konuşmanın geri kalanı burada açılmaz. Bu görüntüleme denetim kaydına
            yazıldı. Okulun prosedürüne göre hareket edin; platform kimseye otomatik bildirim göndermez.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm">
          <blockquote className="whitespace-pre-line break-words rounded-lg bg-muted p-3" data-testid="safeguarding-message">
            {e.content || "(fotoğraflı mesaj, metin yok)"}
          </blockquote>
          {e.reply && (
            <p className="text-muted-foreground">
              <strong>Verilen yanıt:</strong> {e.reply}
            </p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>İnceleme</CardTitle>
          <CardDescription>
            {e.status === "reviewed" && e.reviewedAt
              ? `İncelendi (${formatDateTime(e.reviewedAt)}): ${SAFEGUARDING_OUTCOME_LABELS[e.outcome as SafeguardingOutcome] ?? e.outcome}`
              : "Henüz incelenmedi."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <SafeguardingReviewForm eventId={e.id} current={e.outcome} />
        </CardContent>
      </Card>
      <Link href="/admin/guvenlik" className="text-sm underline">
        Tüm kayıtlar
      </Link>
    </div>
  );
}
