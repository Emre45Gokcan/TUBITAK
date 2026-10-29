import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { BLANK_PERSONA, personaFormDefaults } from "@/lib/persona";
import { findPersonaTemplate } from "@/lib/persona-templates";
import { createPersonaAction } from "@/server/actions/personas";
import { requireRole } from "@/server/session";
import { PersonaForm } from "../persona-form";

export const metadata: Metadata = { title: "Yeni persona" };

export default function NewPersonaPage({ searchParams }: PageProps<"/ogretmen/personalar/yeni">) {
  return (
    <div className="grid gap-6">
      <Link href="/ogretmen/personalar" className="text-sm text-muted-foreground hover:underline">
        ← Personalar
      </Link>
      <Suspense fallback={<PageSkeleton />}>
        <NewPersona searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function NewPersona({ searchParams }: Pick<PageProps<"/ogretmen/personalar/yeni">, "searchParams">) {
  await requireRole("teacher");
  const { sablon } = await searchParams;
  const template = typeof sablon === "string" ? findPersonaTemplate(sablon) : undefined;
  const config = template?.config ?? BLANK_PERSONA;

  return (
    <>
      <PageHeader
        title={template ? `Yeni persona: ${template.config.character.name} kopyası` : "Yeni persona"}
        description="Kaydedince taslak olarak oluşturulur. Öğrencilerin kullanabileceği sürüm için ayrıca yayımlamanız gerekir."
      />
      <PersonaForm
        action={createPersonaAction}
        defaults={personaFormDefaults(config)}
        template={template?.key}
        submitLabel="Taslak olarak kaydet"
        cancelHref="/ogretmen/personalar"
      />
    </>
  );
}
