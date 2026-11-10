import { CircleAlertIcon, InfoIcon, TriangleAlertIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/action-button";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ASSESSMENT_COLUMN_LABELS, type AssessmentColumn, IMPORT_STATUS_LABELS, percentOf } from "@/lib/assessment";
import { formatDate, formatDateTime } from "@/lib/format";
import { SUBJECT_LABELS, type Subject } from "@/lib/persona";
import {
  cancelAssessmentImportAction,
  confirmAssessmentImportAction,
  revertAssessmentImportAction,
} from "@/server/actions/assessments";
import { getAssessmentImport } from "@/server/queries/assessments";

export const metadata: Metadata = { title: "Sonuç aktarımı" };

type Params = PageProps<"/ogretmen/siniflar/[id]/olcme/aktarim/[aktarimId]">;

export default function ImportPage({ params }: Params) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Import params={params} />
    </Suspense>
  );
}

type PreviewRow = NonNullable<Awaited<ReturnType<typeof getAssessmentImport>>["preview"]>["rows"][number];

function RowsTable({ rows, testId }: { rows: PreviewRow[]; testId: string }) {
  return (
    <div className="overflow-x-auto">
      <Table data-testid={testId}>
        <TableHeader>
          <TableRow>
            <TableHead className="text-right">Satır</TableHead>
            <TableHead>Öğrenci</TableHead>
            <TableHead>Ölçme</TableHead>
            <TableHead>Ders · Konu</TableHead>
            <TableHead className="text-right">Puan</TableHead>
            <TableHead>Tarih</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.row}>
              <TableCell className="text-right tabular-nums">{r.row}</TableCell>
              <TableCell>{r.studentName ?? "Artık sınıfta değil (aktarılmaz)"}</TableCell>
              <TableCell>{r.title}</TableCell>
              <TableCell>
                {SUBJECT_LABELS[r.subject as Subject] ?? r.subject} · {r.topic}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {r.score.toLocaleString("tr-TR")}/{r.maxScore.toLocaleString("tr-TR")} (%
                {percentOf(r.score, r.maxScore).toLocaleString("tr-TR")})
              </TableCell>
              <TableCell>{formatDate(r.date)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function IssueList({ issues, testId }: { issues: { row: number; column?: string; message: string }[]; testId: string }) {
  return (
    <ul className="grid gap-1 text-sm" data-testid={testId}>
      {issues.map((issue, i) => (
        <li key={`${issue.row}-${issue.column ?? ""}-${i}`}>
          <span className="tabular-nums">Satır {issue.row}</span>
          {issue.column && ` · ${ASSESSMENT_COLUMN_LABELS[issue.column as AssessmentColumn] ?? issue.column}`}: {issue.message}
        </li>
      ))}
    </ul>
  );
}

async function Import({ params }: Pick<Params, "params">) {
  const { id, aktarimId } = await params;
  const data = await getAssessmentImport(id, aktarimId);
  const { import: imp, preview } = data;
  const back = `/ogretmen/siniflar/${data.classroom.id}/olcme`;
  const fields = { importId: imp.id };

  const fresh = preview?.rows.filter((r) => r.status === "new" && r.studentName) ?? [];
  const existing = preview?.rows.filter((r) => r.status === "existing") ?? [];
  const conflicts = preview?.rows.filter((r) => r.status === "conflict") ?? [];
  const open = imp.status === "preview" && preview && !data.expired;

  return (
    <div className="grid gap-6">
      <Link href={back} className="text-sm text-muted-foreground hover:underline">
        ← Ölçme sonuçları
      </Link>
      <PageHeader
        title={open ? "Aktarım önizlemesi" : `Aktarım: ${IMPORT_STATUS_LABELS[imp.status]}`}
        description={`${imp.fileName} · ${formatDateTime(imp.createdAt)} · ${data.classroom.name}`}
      />

      {data.sameFileImportedAt && (
        <Alert>
          <InfoIcon />
          <AlertDescription>
            Bu dosyanın aynısı {formatDateTime(data.sameFileImportedAt)} tarihinde bu sınıfa aktarıldı. Zaten kayıtlı
            sonuçlar yeniden eklenmez.
          </AlertDescription>
        </Alert>
      )}

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="import-summary">
        {[
          ["Dosyadaki satır", imp.dataRows],
          ["Hatalı satır", imp.errorRows],
          ...(open
            ? [
                ["Eklenecek", fresh.length],
                ["Zaten kayıtlı / çakışan", existing.length + conflicts.length],
              ]
            : [
                ["Eklenen", imp.insertedCount ?? 0],
                [imp.status === "reverted" ? "Geri alınan" : "Atlanan", imp.status === "reverted" ? (imp.revertedCount ?? 0) : (imp.skippedCount ?? 0)],
              ]),
        ].map(([label, value]) => (
          <div key={label} className="grid gap-1 rounded-xl border p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-xl font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      {imp.status === "preview" && data.expired && (
        <Alert>
          <InfoIcon />
          <AlertDescription>Önizlemenin süresi doldu; hiçbir şey aktarılmadı. Dosyayı yeniden yükleyin.</AlertDescription>
        </Alert>
      )}

      {open && preview && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Onay</CardTitle>
              <CardDescription>
                Onaylarsanız yalnızca “Eklenecek” satırlar kaydedilir. Hatalı, tekrar eden, zaten kayıtlı ve çakışan
                satırlar atlanır; mevcut hiçbir kayıt değiştirilmez. Çakışan bir sonucu değiştirmek için öğrencinin profil
                sayfasında düzeltin. Aktarımı sonradan geri alabilirsiniz.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              <ActionButton
                action={confirmAssessmentImportAction}
                fields={fields}
                confirm={{
                  title: `${fresh.length} sonuç eklensin mi?`,
                  description: `${imp.dataRows} satırdan ${fresh.length} tanesi eklenecek; ${imp.dataRows - fresh.length} satır atlanacak.`,
                  confirmLabel: "Aktar",
                }}
              >
                {fresh.length} sonucu aktar
              </ActionButton>
              <ActionButton action={cancelAssessmentImportAction} fields={fields} variant="outline">
                İptal et
              </ActionButton>
            </CardContent>
          </Card>

          {preview.errors.length > 0 && (
            <Alert variant="destructive">
              <CircleAlertIcon />
              <AlertDescription className="grid gap-2">
                <strong>Hatalar ({preview.errors.length}): bu satırlar aktarılmaz.</strong>
                <IssueList issues={preview.errors} testId="import-errors" />
              </AlertDescription>
            </Alert>
          )}
          {conflicts.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <TriangleAlertIcon className="size-4" aria-hidden />
                  Çakışmalar ({conflicts.length})
                </CardTitle>
                <CardDescription>Aynı öğrenci ve ölçme için farklı bir puan zaten kayıtlı. Üzerine yazılmaz.</CardDescription>
              </CardHeader>
              <CardContent>
                <RowsTable rows={conflicts} testId="import-conflicts" />
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle>Eklenecek sonuçlar ({fresh.length})</CardTitle>
            </CardHeader>
            <CardContent>
              {fresh.length ? <RowsTable rows={fresh} testId="import-new" /> : <p className="text-sm text-muted-foreground">Eklenecek yeni sonuç yok.</p>}
            </CardContent>
          </Card>
          {existing.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Zaten kayıtlı ({existing.length})</CardTitle>
                <CardDescription>Aynı değerlerle kayıtlı; yeniden eklenmez.</CardDescription>
              </CardHeader>
              <CardContent>
                <RowsTable rows={existing} testId="import-existing" />
              </CardContent>
            </Card>
          )}
          {preview.duplicates.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Dosyada tekrar eden satırlar ({preview.duplicates.length})</CardTitle>
              </CardHeader>
              <CardContent>
                <IssueList issues={preview.duplicates} testId="import-duplicates" />
              </CardContent>
            </Card>
          )}
          {preview.warnings.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Uyarılar ({preview.warnings.length})</CardTitle>
                <CardDescription>Aktarımı engellemez; kontrol edin.</CardDescription>
              </CardHeader>
              <CardContent>
                <IssueList issues={preview.warnings} testId="import-warnings" />
              </CardContent>
            </Card>
          )}
        </>
      )}

      {imp.status === "completed" && (
        <Card>
          <CardHeader>
            <CardTitle>Geri alma</CardTitle>
            <CardDescription>
              Bu aktarımın eklediği tüm sonuçları (sonradan düzeltilmiş olanlar dahil) siler. Bu aktarımdan önce kayıtlı
              olan sonuçlar etkilenmez.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ActionButton
              action={revertAssessmentImportAction}
              fields={fields}
              variant="outline"
              confirm={{
                title: "Aktarım geri alınsın mı?",
                description: `Bu aktarımın eklediği ${imp.insertedCount ?? 0} sonuç silinir. Bu işlem geri alınamaz.`,
                confirmLabel: "Geri al",
              }}
            >
              Aktarımı geri al
            </ActionButton>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
