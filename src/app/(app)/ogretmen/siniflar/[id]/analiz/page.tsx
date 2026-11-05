import { InfoIcon, LockIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { TrendChart } from "@/components/analytics/trend-chart";
import { NativeSelect } from "@/components/forms/native-select";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Pagination } from "@/components/pagination";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { share } from "@/lib/analytics";
import { formatDateTime } from "@/lib/format";
import { getClassroomAnalytics } from "@/server/queries/analytics";

export const metadata: Metadata = { title: "Sınıf analizi" };

type Params = PageProps<"/ogretmen/siniflar/[id]/analiz">;

export default function AnalyticsPage({ params, searchParams }: Params) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Analytics params={params} searchParams={searchParams} />
    </Suspense>
  );
}

function Stat({ label, value, detail }: { label: string; value: string | number; detail?: string }) {
  return (
    <div className="grid gap-1 rounded-xl border p-4" data-testid={`stat-${label}`}>
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-2xl font-semibold tabular-nums">{value}</span>
      {detail && <span className="text-xs text-muted-foreground">{detail}</span>}
    </div>
  );
}

async function Analytics({ params, searchParams }: Params) {
  const { id } = await params;
  const sp = await searchParams;
  const data = await getClassroomAnalytics(id, sp);
  const { filters, summary, options } = data;
  const base = `/ogretmen/siniflar/${data.classroom.id}/analiz`;
  const kept: Record<string, string | undefined> = {
    ogrenci: filters.studentId ?? undefined,
    odev: filters.assignment === "general" ? "genel" : (filters.assignment ?? undefined),
    persona: filters.persona === "default" ? "varsayilan" : (filters.persona ?? undefined),
    baslangic: filters.range.from,
    bitis: filters.range.to,
  };
  const withFilter = (change: Record<string, string | undefined>) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...kept, ...change })) if (value) query.set(key, value);
    return `${base}?${query}`;
  };

  return (
    <div className="grid gap-6">
      <Link href={`/ogretmen/siniflar/${data.classroom.id}`} className="text-sm text-muted-foreground hover:underline">
        ← {data.classroom.name}
      </Link>
      <PageHeader
        title="Sınıf analizi"
        description={`${data.classroom.name} · ${filters.range.from} – ${filters.range.to} (${filters.range.days} gün, Türkiye saati)`}
      />

      <Alert>
        <InfoIcon />
        <AlertDescription>
          Bu sayılar web robotunun kullanımını gösterir; öğrenmeyi, başarıyı ya da ödevin tamamlandığını göstermez.
          İpucu sayısı ve cevap politikasına uyum ölçülmediği için gösterilmez. Yalnızca sınıfa şu an kayıtlı
          öğrencilerin, saklama süresi ({data.retentionDays} gün) dolmamış konuşmaları sayılır; önizlemeler hiç
          kaydedilmez.
        </AlertDescription>
      </Alert>

      <form className="flex flex-wrap items-end gap-3" role="search" aria-label="Filtreler">
        <div className="grid gap-1.5">
          <Label htmlFor="f-from">Başlangıç</Label>
          <Input id="f-from" type="date" name="baslangic" defaultValue={filters.range.from} className="w-40" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="f-to">Bitiş</Label>
          <Input id="f-to" type="date" name="bitis" defaultValue={filters.range.to} className="w-40" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="f-student">Öğrenci</Label>
          <NativeSelect id="f-student" name="ogrenci" defaultValue={kept.ogrenci ?? ""} className="w-48">
            <option value="">Tüm öğrenciler</option>
            {options.students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="f-assignment">Ödev</Label>
          <NativeSelect id="f-assignment" name="odev" defaultValue={kept.odev ?? ""} className="w-48">
            <option value="">Tümü</option>
            <option value="genel">Genel sohbet</option>
            {options.assignments.map((a) => (
              <option key={a.id} value={a.id}>
                {a.title}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="f-persona">Persona</Label>
          <NativeSelect id="f-persona" name="persona" defaultValue={kept.persona ?? ""} className="w-56">
            <option value="">Tümü</option>
            <option value="varsayilan">Varsayılan robot</option>
            {options.personas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <Button type="submit">Uygula</Button>
        <Link href={base} className={buttonVariants({ variant: "ghost" })}>
          Sıfırla
        </Link>
      </form>
      {filters.range.problem && <p className="text-sm text-destructive">{filters.range.problem}</p>}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Konuşma" value={summary.conversations} detail="Aralıkta en az bir mesajı olan" />
        <Stat label="Öğrenci mesajı" value={summary.studentMessages} />
        <Stat label="Robot yanıtı" value={summary.replies} />
        <Stat label="Aktif öğrenci" value={summary.activeStudents} detail={`Kayıtlı: ${share(summary.activeStudents, data.enrolled)}`} />
        <Stat label="Sesli mesaj" value={summary.voiceMessages} detail={`Öğrenci mesajlarından: ${share(summary.voiceMessages, summary.studentMessages)}`} />
      </div>

      <Card>
        <CardContent className="pt-4">
          <TrendChart points={data.trend} bucket={filters.range.bucket} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Öğrenciler</CardTitle>
          <CardDescription>Sınıfa kayıtlı öğrenciler; aralıktaki etkinlikleri. Bir öğrenciye tıklayınca analiz o öğrenciyle sınırlanır.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          <div className="overflow-x-auto">
            <Table data-testid="students-table">
              <TableHeader>
                <TableRow>
                  <TableHead>Öğrenci</TableHead>
                  <TableHead className="text-right">Konuşma</TableHead>
                  <TableHead className="text-right">Öğrenci mesajı</TableHead>
                  <TableHead>Son etkinlik</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.students.rows.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>
                      <Link href={withFilter({ ogrenci: s.id })} className="hover:underline">
                        {s.name}
                      </Link>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{s.conversations}</TableCell>
                    <TableCell className="text-right tabular-nums">{s.studentMessages}</TableCell>
                    <TableCell>{s.lastActivity ? formatDateTime(s.lastActivity) : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination basePath={base} params={kept} page={data.students.page} pageCount={data.students.pageCount} />
        </CardContent>
      </Card>

      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Ödevler</CardTitle>
            <CardDescription>Katılım: aralıkta ödevde en az bir mesajı olan öğrenci / kayıtlı öğrenci.</CardDescription>
          </CardHeader>
          <CardContent>
            {data.assignments.length === 0 ? (
              <p className="text-sm text-muted-foreground">Yayımlanmış ödev yok.</p>
            ) : (
              <Table data-testid="assignments-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>Ödev</TableHead>
                    <TableHead>Katılım</TableHead>
                    <TableHead className="text-right">Konuşma</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.assignments.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell>
                        <span className="grid">
                          <Link href={withFilter({ odev: a.id })} className="hover:underline">
                            {a.title}
                          </Link>
                          <span className="text-xs text-muted-foreground">{a.persona}</span>
                        </span>
                      </TableCell>
                      <TableCell className="tabular-nums">{share(a.participants, data.enrolled)}</TableCell>
                      <TableCell className="text-right tabular-nums">{a.conversations}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Persona sürümleri</CardTitle>
            <CardDescription>
              Kullanım ve öğretmen değerlendirmeleri. Değerlendirmeler öğretmenlerin işaretlediği yanıtlardır; bir
              personanın daha iyi öğrettiğini göstermez.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {data.personas.length === 0 ? (
              <p className="text-sm text-muted-foreground">Bu aralıkta etkinlik yok.</p>
            ) : (
              <Table data-testid="personas-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>Persona</TableHead>
                    <TableHead className="text-right">Öğrenci</TableHead>
                    <TableHead className="text-right">Konuşma</TableHead>
                    <TableHead className="text-right">Öğretmen işareti: yanlış / yararlı</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.personas.map((p) => (
                    <TableRow key={p.versionId ?? "default"}>
                      <TableCell>{p.label}</TableCell>
                      <TableCell className="text-right tabular-nums">{p.participants}</TableCell>
                      <TableCell className="text-right tabular-nums">{p.conversations}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {p.flagged.incorrect} / {p.flagged.helpful}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {!data.transcripts && <LockIcon className="size-4" aria-hidden />}
            Konuşma metinleri
          </CardTitle>
          <CardDescription>
            {data.transcripts
              ? "Bu sınıf için konuşma metinlerine erişim açık. Açtığınız her konuşma, kimin ne zaman açtığıyla birlikte denetim kaydına yazılır (içerik yazılmaz)."
              : "Kapalı. Konuşma metinlerine erişim, okulun onaylı gizlilik politikası ve hukuki dayanağıyla yalnızca yönetici tarafından açılabilir. Siz yalnızca yukarıdaki sayıları görürsünüz."}
          </CardDescription>
        </CardHeader>
        {data.transcripts && data.conversations && (
          <CardContent className="grid gap-3">
            {data.conversations.rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">Bu aralıkta konuşma yok.</p>
            ) : (
              <Table data-testid="conversations-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>Öğrenci</TableHead>
                    <TableHead>Ödev / persona</TableHead>
                    <TableHead className="text-right">Mesaj</TableHead>
                    <TableHead>Son mesaj</TableHead>
                    <TableHead className="text-right">
                      <span className="sr-only">Aç</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.conversations.rows.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>{c.studentName}</TableCell>
                      <TableCell>
                        <span className="grid">
                          {c.assignmentTitle ?? "Genel sohbet"}
                          <span className="text-xs text-muted-foreground">{c.persona}</span>
                        </span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{c.messages}</TableCell>
                      <TableCell>{formatDateTime(c.lastActivity)}</TableCell>
                      <TableCell className="text-right">
                        {/* No prefetch: opening a transcript is an audited access. */}
                        <Link
                          href={`${base}/konusmalar/${c.id}`}
                          prefetch={false}
                          className={buttonVariants({ variant: "outline", size: "sm" })}
                        >
                          Konuşmayı aç
                        </Link>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <Pagination
              basePath={base}
              params={{ ...kept, sayfa: String(data.students.page) }}
              page={data.conversations.page}
              pageCount={data.conversations.pageCount}
              pageParam="konusmaSayfa"
            />
          </CardContent>
        )}
      </Card>
    </div>
  );
}
