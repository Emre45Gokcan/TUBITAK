import { EyeIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PersonaPreview } from "@/components/companion/persona-preview";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { webRobotEnabled } from "@/server/companion/config";
import { studentImagesEnabled } from "@/server/images/config";
import { listPreviewOptions } from "@/server/queries/personas";
import { requireRole } from "@/server/session";

export const metadata: Metadata = { title: "Persona deneme alanı" };

export default function PersonaSandboxPage({ searchParams }: PageProps<"/ogretmen/personalar/onizle">) {
  return (
    <div className="grid gap-6">
      <Link href="/ogretmen/personalar" className="text-sm text-muted-foreground hover:underline">
        ← Personalar
      </Link>
      <PageHeader
        title="Persona deneme alanı"
        description="Bir personayı sınıftan bağımsız olarak deneyin; kendinizi bir öğrencinin yerine koyarak sorular sorun."
      />
      <Alert>
        <EyeIcon />
        <AlertTitle>Önizleme modu</AlertTitle>
        <AlertDescription>
          Mesajlar ve deneme fotoğrafları kaydedilmez ve hiçbir öğrencinin verisine yazılmaz; sayfayı yenileyince
          konuşma silinir. Yanıtlar yapay zekâ servisine gönderilir ve kullanım ücreti oluşturur.
        </AlertDescription>
      </Alert>
      <Suspense fallback={<PageSkeleton />}>
        <Sandbox searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Sandbox({ searchParams }: Pick<PageProps<"/ogretmen/personalar/onizle">, "searchParams">) {
  const viewer = await requireRole("teacher");
  const { persona } = await searchParams;
  if (!(await webRobotEnabled())) {
    return <p className="text-sm text-muted-foreground">Web robotu bu ortamda henüz kullanıma açılmadı.</p>;
  }
  const options = await listPreviewOptions(viewer);
  const initialRef = typeof persona === "string" ? persona : "default";
  // Keyed: opening the sandbox for another persona must not keep the previous selection.
  return (
    <PersonaPreview key={initialRef} options={options} initialRef={initialRef} imagesAllowed={(await studentImagesEnabled())} />
  );
}
