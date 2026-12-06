import { BotIcon, FlaskConicalIcon, PlusIcon, VenetianMaskIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { RobotFace } from "@/components/companion/robot-face";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { PersonaStatusBadge } from "@/components/persona/persona-summary";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate } from "@/lib/format";
import { METHOD_LABELS, SUBJECT_LABELS, gradeRangeLabel } from "@/lib/persona";
import { PERSONA_TEMPLATES } from "@/lib/persona-templates";
import { listMyPersonas } from "@/server/queries/personas";

export const metadata: Metadata = { title: "Personalar" };

export default function PersonasPage() {
  return (
    <div className="grid gap-8">
      <PageHeader
        icon={VenetianMaskIcon}
        title="Personalar"
        description="Pedagojik personalar: web robotunun karakteri ve öğretim yöntemi. Bir personayı yayımlayıp bir ödeve bağladığınızda, öğrenciler o ödevde robotla bu personayla konuşur."
        actions={
          <>
            <Link href="/ogretmen/personalar/onizle" className={buttonVariants({ variant: "outline" })}>
              <FlaskConicalIcon aria-hidden />
              Deneme alanı
            </Link>
            <Link href="/ogretmen/personalar/yeni" className={buttonVariants()}>
              <PlusIcon aria-hidden />
              Yeni persona
            </Link>
          </>
        }
      />
      <HowToAssign />
      <Suspense fallback={<PageSkeleton />}>
        <MyPersonas />
      </Suspense>
      <Templates />
    </div>
  );
}

async function MyPersonas() {
  const personas = await listMyPersonas();
  return (
    <section className="grid gap-4" aria-labelledby="my-personas">
      <h2 id="my-personas" className="font-heading text-lg font-semibold">
        Personalarım
      </h2>
      {personas.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Henüz personanız yok. Aşağıdaki hazır personalardan birini kopyalayarak başlayabilirsiniz.
        </p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {personas.map((p) => (
            <li key={p.id}>
              <Link
                href={`/ogretmen/personalar/${p.id}`}
                className="block h-full rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <Card className={p.status === "archived" ? "h-full opacity-70" : "h-full transition-colors hover:bg-muted/40"}>
                  <CardHeader>
                    <CardTitle className="flex flex-wrap items-center gap-2">{p.name}</CardTitle>
                    <CardDescription>{METHOD_LABELS[p.draft.teaching.method].label}</CardDescription>
                  </CardHeader>
                  <CardContent className="mt-auto flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <PersonaStatusBadge status={p.status} version={p.latestVersion} />
                    {p.unpublishedChanges && p.status !== "archived" && <Badge variant="secondary">Yayımlanmamış değişiklik</Badge>}
                    <span>Güncellendi: {formatDate(p.updatedAt)}</span>
                  </CardContent>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The path from a persona to the students' web robot, in three steps. */
function HowToAssign() {
  return (
    <section aria-labelledby="how-to-assign">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2 id="how-to-assign" className="flex items-center gap-2">
              <BotIcon className="size-4" aria-hidden />
              Web robotuna persona nasıl atanır?
            </h2>
          </CardTitle>
          <CardDescription>
            Robot, öğrencinin çalıştığı ödevin personasıyla konuşur. Genel sohbette varsayılan çalışma robotu kullanılır.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="grid gap-3 text-sm sm:grid-cols-3">
            <li className="grid content-start gap-1 rounded-lg border p-3">
              <span className="font-medium">1. Persona hazırlayın</span>
              <span className="text-muted-foreground">Yeni bir persona oluşturun ya da aşağıdaki hazır personalardan birini kopyalayın.</span>
            </li>
            <li className="grid content-start gap-1 rounded-lg border p-3">
              <span className="font-medium">2. Yayımlayın</span>
              <span className="text-muted-foreground">Persona sayfasında “Yayımla”ya basın. Yalnızca yayımlanmış sürümler robota atanabilir.</span>
            </li>
            <li className="grid content-start gap-1 rounded-lg border p-3">
              <span className="font-medium">3. Bir sınıfa atayın</span>
              <span className="text-muted-foreground">
                Persona sayfasındaki “Web robotunda kullan” bölümünden sınıfı seçin, ödevi kaydedip yayımlayın.
              </span>
            </li>
          </ol>
        </CardContent>
      </Card>
    </section>
  );
}

function Templates() {
  return (
    <section className="grid gap-4" aria-labelledby="templates">
      <div className="grid gap-1">
        <h2 id="templates" className="font-heading text-lg font-semibold">
          Hazır personalar
        </h2>
        <p className="text-sm text-muted-foreground">
          Lise (9-12. sınıf) için hazırlanmış altı başlangıç personası. Değiştirilemezler; kopyalayıp kendinize göre
          düzenleyebilir, adını ve görünümünü değiştirebilirsiniz.
        </p>
      </div>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {PERSONA_TEMPLATES.map(({ key, config, example, avoid }) => (
          <li key={key}>
            <Card className="h-full">
              <CardHeader className="grid grid-cols-[5rem_1fr] items-center gap-3">
                <RobotFace emotion="happy" phase="idle" look={config.character.avatar} className="rounded-lg" />
                <div className="grid gap-1">
                  <CardTitle>{config.character.name}</CardTitle>
                  <CardDescription>{METHOD_LABELS[config.teaching.method].label}</CardDescription>
                </div>
              </CardHeader>
              <CardContent className="grid gap-3 text-sm">
                <p>{config.character.description}</p>
                <dl className="grid gap-1 text-xs">
                  <div>
                    <dt className="inline text-muted-foreground">Örnek kullanım: </dt>
                    <dd className="inline">{example}</dd>
                  </div>
                  <div>
                    <dt className="inline text-muted-foreground">Kaçınır: </dt>
                    <dd className="inline">{avoid}</dd>
                  </div>
                  <div>
                    <dt className="inline text-muted-foreground">Kapsam: </dt>
                    <dd className="inline">
                      {config.scope.subjects.map((s) => SUBJECT_LABELS[s]).join(", ")} · {gradeRangeLabel(config.scope)}
                    </dd>
                  </div>
                </dl>
                <div className="mt-auto flex flex-wrap gap-2">
                  <Link
                    href={`/ogretmen/personalar/onizle?persona=template:${key}`}
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                  >
                    Önizle
                  </Link>
                  <Link href={`/ogretmen/personalar/yeni?sablon=${key}`} className={buttonVariants({ size: "sm" })}>
                    Kopyala ve düzenle
                  </Link>
                </div>
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}
