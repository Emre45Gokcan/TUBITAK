import { PencilIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/action-button";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { PersonaStatusBadge, PersonaSummary, describePersonaEvent } from "@/components/persona/persona-summary";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime } from "@/lib/format";
import { duplicatePersonaAction, publishPersonaAction, setPersonaArchivedAction } from "@/server/actions/personas";
import { getMyPersona } from "@/server/queries/personas";

export const metadata: Metadata = { title: "Persona" };

export default function PersonaPage({ params }: PageProps<"/ogretmen/personalar/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <PersonaDetail params={params} />
    </Suspense>
  );
}

async function PersonaDetail({ params }: Pick<PageProps<"/ogretmen/personalar/[id]">, "params">) {
  const { id } = await params;
  const { persona, status, unpublishedChanges, versions, events } = await getMyPersona(id);
  const fields = { personaId: persona.id };
  const archived = status === "archived";
  const latest = versions[0];

  return (
    <div className="grid gap-6">
      <Link href="/ogretmen/personalar" className="text-sm text-muted-foreground hover:underline">
        ← Personalar
      </Link>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {persona.name}
            <PersonaStatusBadge status={status} version={latest?.version} />
            {unpublishedChanges && !archived && latest && <Badge variant="secondary">Yayımlanmamış değişiklik</Badge>}
          </span>
        }
        description={
          latest
            ? `Yayımlanan sürüm ${latest.version} değişmez. Taslakta yaptığınız değişiklikler yeniden yayımlayınca yeni sürüm olur.`
            : "Henüz yayımlanmadı. Yayımlanan her sürüm kalıcı olarak saklanır ve sonradan değişmez."
        }
        actions={
          <>
            {!archived && (
              <Link href={`/ogretmen/personalar/${persona.id}/duzenle`} className={buttonVariants({ variant: "outline" })}>
                <PencilIcon aria-hidden />
                Düzenle
              </Link>
            )}
            {!archived && (
              <Link
                href={`/ogretmen/personalar/onizle?persona=persona:${persona.id}`}
                className={buttonVariants({ variant: "outline" })}
              >
                Taslağı önizle
              </Link>
            )}
            {!archived && unpublishedChanges && (
              <ActionButton
                action={publishPersonaAction}
                fields={fields}
                confirm={{
                  title: latest ? `Sürüm ${latest.version + 1} yayımlansın mı?` : "Persona yayımlansın mı?",
                  description:
                    "Taslağın şu anki hali yeni, değiştirilemez bir sürüm olarak kaydedilir. Önceki sürümler aynen korunur.",
                  confirmLabel: "Yayımla",
                }}
              >
                Yayımla
              </ActionButton>
            )}
            <ActionButton action={duplicatePersonaAction} fields={fields} variant="outline">
              Kopyala
            </ActionButton>
            {archived ? (
              <ActionButton action={setPersonaArchivedAction} fields={{ ...fields, archived: "false" }} variant="outline">
                Arşivden çıkar
              </ActionButton>
            ) : (
              <ActionButton
                action={setPersonaArchivedAction}
                fields={{ ...fields, archived: "true" }}
                variant="outline"
                confirm={{
                  title: "Persona arşivlensin mi?",
                  description: "Arşivlenen persona düzenlenemez ve önizleme listesinde görünmez. Yayımlanmış sürümleri silinmez.",
                  confirmLabel: "Arşivle",
                }}
              >
                Arşivle
              </ActionButton>
            )}
          </>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>Taslak</CardTitle>
          <CardDescription>Düzenlediğiniz güncel hal (revizyon {persona.revision}).</CardDescription>
        </CardHeader>
        <CardContent>
          <PersonaSummary config={persona.draft} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Yayımlanan sürümler</CardTitle>
          <CardDescription>Her sürüm kalıcıdır; veritabanı yayımlanmış bir sürümün değiştirilmesine veya silinmesine izin vermez.</CardDescription>
        </CardHeader>
        <CardContent>
          {versions.length === 0 ? (
            <p className="text-sm text-muted-foreground">Henüz yayımlanmış sürüm yok.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Sürüm</TableHead>
                    <TableHead>Ad</TableHead>
                    <TableHead>Yayımlanma</TableHead>
                    <TableHead className="text-right">
                      <span className="sr-only">İşlemler</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {versions.map((v) => (
                    <TableRow key={v.id}>
                      <TableCell className="font-medium">Sürüm {v.version}</TableCell>
                      <TableCell>{v.config.character.name}</TableCell>
                      <TableCell>{formatDateTime(v.createdAt)}</TableCell>
                      <TableCell className="text-right">
                        {!archived && (
                          <Link
                            href={`/ogretmen/personalar/onizle?persona=version:${v.id}`}
                            className={buttonVariants({ variant: "outline", size: "sm" })}
                          >
                            Önizle
                          </Link>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Değişiklik kaydı</CardTitle>
          <CardDescription>Kim neyi ne zaman değiştirdi. Kayıtlar silinemez veya değiştirilemez.</CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="grid gap-2 text-sm" data-testid="persona-audit">
            {events.map((event) => (
              <li key={event.id} className="flex flex-wrap justify-between gap-2 border-b pb-2 last:border-0">
                <span>{describePersonaEvent(event.action, event.details)}</span>
                <span className="text-xs text-muted-foreground">{formatDateTime(event.createdAt)}</span>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}
