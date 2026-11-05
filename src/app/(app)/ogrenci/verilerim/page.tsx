import { DownloadIcon } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime } from "@/lib/format";
import { getMyDataOverview } from "@/server/queries/privacy";
import { DeletionRequestForm } from "./deletion-form";

export const metadata: Metadata = { title: "Verilerim" };

const STATUS = { pending: "Bekliyor", completed: "Tamamlandı", rejected: "Reddedildi" } as const;

export default function MyDataPage() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Verilerim"
        description="Web robotuyla yaptığın konuşmalardan neyin saklandığı, ne kadar süre saklandığı ve kimin görebildiği."
      />
      <Suspense fallback={<PageSkeleton />}>
        <MyData />
      </Suspense>
    </div>
  );
}

async function MyData() {
  const { classes, requests, pending } = await getMyDataOverview();
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Saklanan konuşmalar</CardTitle>
          <CardDescription>
            Yazdığın ya da sesinden yazıya çevrilen mesajlar ve robotun yanıtları saklanır. Ses kayıtların saklanmaz.
            Konuşmalar, son mesajdan sonra sınıfın saklama süresi dolunca otomatik silinir.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {classes.length === 0 ? (
            <p className="text-sm text-muted-foreground">Saklanan bir konuşman yok.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table data-testid="my-data">
                <TableHeader>
                  <TableRow>
                    <TableHead>Sınıf</TableHead>
                    <TableHead className="text-right">Konuşma</TableHead>
                    <TableHead className="text-right">Mesaj</TableHead>
                    <TableHead>Saklama</TableHead>
                    <TableHead>Öğretmen konuşmaları okuyabilir mi?</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {classes.map((c) => (
                    <TableRow key={c.classroomId}>
                      <TableCell>{c.classroomName}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.conversations}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.messages}</TableCell>
                      <TableCell>Son mesajdan {c.retentionDays} gün</TableCell>
                      <TableCell>{c.transcriptAccess ? "Evet (okul onayıyla)" : "Hayır, yalnızca sayısal özetler"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <a href="/api/ogrenci/verilerim" download className={`${buttonVariants({ variant: "outline" })} mt-4`}>
            <DownloadIcon aria-hidden />
            Konuşmalarımı indir (JSON)
          </a>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Silme talebi</CardTitle>
          <CardDescription>
            Konuşmalarının saklama süresinden önce silinmesini isteyebilirsin. Talebini okul yöneticisi inceler;
            tamamlanınca konuşmalar ve onlara bağlı tüm veriler silinir.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {pending ? (
            <p className="text-sm">Bekleyen bir talebin var. Sonuçlanınca yeni talep oluşturabilirsin.</p>
          ) : (
            <DeletionRequestForm classes={classes.map((c) => ({ id: c.classroomId, name: c.classroomName }))} />
          )}
          {requests.length > 0 && (
            <ul className="grid gap-2 text-sm" data-testid="my-requests">
              {requests.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-lg border p-2">
                  <Badge variant={r.status === "pending" ? "secondary" : "outline"}>{STATUS[r.status]}</Badge>
                  <span>{r.classroomName ? `Yalnızca: ${r.classroomName}` : "Tüm sınıflar"}</span>
                  <span className="text-xs text-muted-foreground">{formatDateTime(r.createdAt)}</span>
                  {r.status === "completed" && <span className="text-xs">({r.deletedSessions} konuşma silindi)</span>}
                  {r.status === "rejected" && r.resolution && <span className="text-xs">Gerekçe: {r.resolution}</span>}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  );
}
