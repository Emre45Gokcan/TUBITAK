import { LockIcon, ShieldCheckIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { EMOTION_LABELS } from "@/lib/robot-config";
import { cn } from "@/lib/utils";
import { getTranscript } from "@/server/queries/privacy";
import { ReviewForm } from "./review-form";

export const metadata: Metadata = { title: "Konuşma" };

type Params = PageProps<"/ogretmen/siniflar/[id]/analiz/konusmalar/[konusmaId]">;

export default function TranscriptPage({ params }: Params) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Transcript params={params} />
    </Suspense>
  );
}

async function Transcript({ params }: Pick<Params, "params">) {
  const { id, konusmaId } = await params;
  const data = await getTranscript(id, konusmaId);
  const back = `/ogretmen/siniflar/${data.classroom.id}/analiz`;

  if (!data.allowed) {
    return (
      <div className="grid gap-6">
        <Link href={back} className="text-sm text-muted-foreground hover:underline">
          ← Sınıf analizi
        </Link>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <LockIcon className="size-4" aria-hidden />
              Konuşma metinlerine erişim kapalı
            </CardTitle>
            <CardDescription>
              Bu sınıfta konuşma metinleri gösterilmez. Erişim, okulun onaylı gizlilik politikası ve hukuki dayanağıyla
              yalnızca yönetici tarafından açılabilir.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const { session, messages } = data;
  return (
    <div className="grid gap-6">
      <Link href={back} className="text-sm text-muted-foreground hover:underline">
        ← Sınıf analizi
      </Link>
      <PageHeader
        title={`${session.studentName} · ${session.assignmentTitle ?? "Genel sohbet"}`}
        description={`${session.persona} · Başlangıç: ${formatDateTime(session.createdAt)}`}
      />
      <Alert>
        <ShieldCheckIcon />
        <AlertDescription>
          Bu konuşmayı açtığınız denetim kaydına yazıldı (içerik yazılmaz); öğrencinin gönderdiği her fotoğrafın
          görüntülenmesi de ayrıca kaydedilir. Değerlendirmeleriniz ve notlarınız yalnızca sizin içindir; öğrenci görmez
          ve konuşma silinince onlar da silinir.
        </AlertDescription>
      </Alert>
      <ol className="grid gap-3" data-testid="transcript">
        {messages.map((m) => (
          <li
            key={m.id}
            className={cn(
              "grid max-w-[85%] gap-1 rounded-xl px-3 py-2 text-sm",
              m.role === "user" ? "justify-self-end bg-muted" : "justify-self-start ring-1 ring-foreground/10",
            )}
          >
            <span className="text-xs text-muted-foreground">
              {m.role === "user" ? `Öğrenci${m.inputMode === "voice" ? " (sesli)" : ""}` : `Robot${m.emotion ? ` · ${EMOTION_LABELS[m.emotion]}` : ""}`}{" "}
              · {formatDateTime(m.createdAt)}
            </span>
            {m.imageId && (
              // Served only to this teacher while transcripts are allowed; each view is audited.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/companion/images/${m.imageId}`}
                alt="Öğrencinin gönderdiği fotoğraf"
                loading="lazy"
                className="max-h-72 w-auto max-w-full justify-self-start rounded-lg border bg-background object-contain"
              />
            )}
            {m.content && <span className="whitespace-pre-line break-words">{m.content}</span>}
            {m.personalization && (
              <details className="text-xs text-muted-foreground" data-testid="personalization-decision">
                <summary className="cursor-pointer">Bu yanıt ölçme sonuçlarıyla kişiselleştirildi; gönderilen bağlam</summary>
                <pre className="mt-1 whitespace-pre-wrap rounded-md bg-muted p-2 font-sans">{m.personalization}</pre>
              </details>
            )}
            {m.agentExplanation && (
              <details className="text-xs text-muted-foreground" data-testid="transcript-agent">
                <summary className="cursor-pointer">Ajan kararı: {m.agentOutcome === "adapted" ? "uyarlandı" : "sabit persona"}</summary>
                <p className="mt-1">{m.agentExplanation}</p>
                {m.agentReview && (
                  <p className="mt-1 font-medium" data-testid="transcript-agent-review">
                    {m.agentReview}
                  </p>
                )}
              </details>
            )}
            {m.sources.length > 0 && (
              <details className="text-xs text-muted-foreground" data-testid="transcript-sources">
                <summary className="cursor-pointer">
                  Kaynaklar: {m.sources.length} parça bulundu, {m.sources.filter((s) => s.cited).length} tanesi gösterildi
                </summary>
                <ul className="mt-1 grid gap-1">
                  {m.sources.map((s) => (
                    <li key={s.label}>
                      <strong>{s.cited ? "Gösterildi" : "Bulundu, kullanılmadı"}</strong> · {s.label} · {s.title} (sürüm{" "}
                      {s.resourceVersion}){s.page ? ` · s. ${s.page}` : s.heading ? ` · ${s.heading}` : ""}
                      <q className="block">{s.excerpt}</q>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {m.role === "assistant" && <ReviewForm messageId={m.id} current={m.review} />}
          </li>
        ))}
      </ol>
    </div>
  );
}
