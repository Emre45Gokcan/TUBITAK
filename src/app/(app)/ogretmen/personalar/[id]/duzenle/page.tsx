import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { personaFormDefaults } from "@/lib/persona";
import { updatePersonaAction } from "@/server/actions/personas";
import { getMyPersona } from "@/server/queries/personas";
import { PersonaForm } from "../../persona-form";

export const metadata: Metadata = { title: "Personayı düzenle" };

export default function EditPersonaPage({ params }: PageProps<"/ogretmen/personalar/[id]/duzenle">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <EditPersona params={params} />
    </Suspense>
  );
}

async function EditPersona({ params }: Pick<PageProps<"/ogretmen/personalar/[id]/duzenle">, "params">) {
  const { id } = await params;
  const { persona, status, versions } = await getMyPersona(id);
  const back = `/ogretmen/personalar/${persona.id}`;

  return (
    <div className="grid gap-6">
      <Link href={back} className="text-sm text-muted-foreground hover:underline">
        ← {persona.name}
      </Link>
      <PageHeader
        title="Personayı düzenle"
        description={
          versions.length
            ? `Taslağı düzenliyorsunuz. Yayımlanan sürüm ${versions[0].version} değişmez; değişiklikler yeniden yayımlayınca yeni sürüm olur.`
            : "Taslağı düzenliyorsunuz."
        }
      />
      {status === "archived" ? (
        <p className="text-sm text-muted-foreground">Arşivlenmiş bir persona düzenlenemez. Önce arşivden çıkarın.</p>
      ) : (
        <PersonaForm
          // The revision makes a save from an outdated tab fail instead of overwriting newer changes.
          action={updatePersonaAction.bind(null, persona.id, persona.revision)}
          defaults={personaFormDefaults(persona.draft)}
          submitLabel="Taslağı kaydet"
          cancelHref={back}
        />
      )}
    </div>
  );
}
