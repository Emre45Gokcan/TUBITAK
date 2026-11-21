import { FlaskConicalIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/action-button";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { GrantResearchAccessForm } from "@/components/research/forms";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate } from "@/lib/format";
import { revokeResearchAccessAction } from "@/server/actions/research";
import { getResearchAccessAdministration } from "@/server/queries/research";

export const metadata: Metadata = { title: "Araştırma erişimi" };

export default function ResearchAccessPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ResearchAccess />
    </Suspense>
  );
}

async function ResearchAccess() {
  const data = await getResearchAccessAdministration();
  return (
    <div className="grid gap-6">
      <PageHeader title="Araştırma erişimi" description="Sentetik değerlendirme panosuna kimin erişebileceği." />
      <Alert>
        <FlaskConicalIcon />
        <AlertDescription>
          Değerlendirme panosu yalnızca sentetik senaryoları ve sahte yapay zekâyı kullanır; öğrenci, sınıf ya da not verisi göstermez.
          Erişim için hesabın yönetici ya da <strong>araştırmacı</strong> rolünde olması (rol, Kullanıcılar sayfasından verilir; araştırmacı
          hesapları sınıflara, öğrencilere ve web robotuna erişemez) ve burada gerekçeyle açıkça izin verilmesi gerekir. Gerçek öğrencilerle
          bir çalışma bu panodan başlatılamaz ve kimse araştırma grubuna otomatik atanmaz.
        </AlertDescription>
      </Alert>
      <Card>
        <CardHeader>
          <CardTitle>Erişimi olan hesaplar</CardTitle>
          <CardDescription>
            {data.selfGranted ? (
              <>
                Sizin de erişiminiz var: <Link href="/arastirma" className="underline">değerlendirme panosu</Link>.
              </>
            ) : (
              "Panoyu kendiniz görmek için kendinize de gerekçeyle erişim vermeniz gerekir."
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm">
          {data.grants.length === 0 ? (
            <p className="text-muted-foreground">Kimseye erişim verilmedi.</p>
          ) : (
            <ul className="grid gap-2" data-testid="research-grants">
              {data.grants.map((g) => (
                <li key={g.userId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2">
                  <span>
                    <strong>{g.name}</strong> ({g.role === "admin" ? "yönetici" : "araştırmacı"}) · {formatDate(g.createdAt)}
                    <span className="block text-xs text-muted-foreground">{g.basis}</span>
                  </span>
                  <ActionButton
                    action={revokeResearchAccessAction}
                    fields={{ userId: g.userId }}
                    variant="outline"
                    size="sm"
                    confirm={{ title: "Erişim kaldırılsın mı?", description: "Hesap değerlendirme panosunu artık göremez.", confirmLabel: "Erişimi kaldır" }}
                  >
                    Kaldır
                  </ActionButton>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Erişim ver</CardTitle>
          <CardDescription>Gerekçe izinle birlikte saklanır; denetim kaydına yalnızca rol yazılır.</CardDescription>
        </CardHeader>
        <CardContent>
          <GrantResearchAccessForm eligible={data.eligible} />
        </CardContent>
      </Card>
    </div>
  );
}
