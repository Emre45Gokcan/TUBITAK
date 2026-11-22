import { ToggleRightIcon } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionButton } from "@/components/action-button";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { PlatformFeature } from "@/lib/platform-features";
import { setPlatformFeatureAction } from "@/server/actions/platform-features";
import { getPlatformFeatureAdministration } from "@/server/queries/platform-features";

export const metadata: Metadata = { title: "Platform özellikleri" };

/** Turning these on affects real students' data, so the admin confirms first. */
const CONFIRM_ON: Partial<Record<PlatformFeature, string>> = {
  personalization: "Robot yanıtları öğrencilerin ölçme sonuçlarına göre uyarlanabilir (sınıf ve ödev ayrıca açmalıdır). Gerçek öğrenciler için okul izni ve hukuki dayanak gerekir.",
  transcriptAccess: "Yönetici bir sınıfta ayrıca açarsa öğretmen öğrenci konuşmalarının tam metnini okuyabilir. Gerçek öğrenciler için onaylı gizlilik politikası gerekir.",
  miniAssessmentAi: "Puan önerisi için öğrencilerin yazılı yanıtları (isimsiz) yapay zekâ sağlayıcısına gönderilir.",
};

export default function PlatformFeaturesPage() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Platform özellikleri"
        description="Özellikler varsayılan olarak açıktır. Burada kapattığınız özellik, öğretmenin sınıf ve ödev ayarları ne olursa olsun kapalı kalır."
      />
      <Suspense fallback={<PageSkeleton />}>
        <Features />
      </Suspense>
    </div>
  );
}

async function Features() {
  const features = await getPlatformFeatureAdministration();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ToggleRightIcon className="size-4" aria-hidden />
          Özellik anahtarları
        </CardTitle>
        <CardDescription>
          Öğretmenler bu anahtarları görmez ve değiştiremez. Bir özellik açıkken de her sınıfta öğretmen (ve gerekiyorsa ödev) ayrıca
          açmalıdır. Dağıtımda ilgili değişken <code>=0</code> ayarlıysa özellik buradan açılamaz.
        </CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table data-testid="platform-features">
          <TableHeader>
            <TableRow>
              <TableHead>Özellik</TableHead>
              <TableHead>Durum</TableHead>
              <TableHead className="text-right">Anahtar</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {features.map((f) => {
              const warnings = [
                !f.deploymentAllowed && `Dağıtımda kapatılmış (${f.envVar}=0)`,
                !f.storageReady && "Özel depolama yapılandırılmamış",
                !f.requiresOn && `Önce “${f.requiresLabel}” açılmalı`,
              ].filter(Boolean);
              const confirm = !f.switchOn ? CONFIRM_ON[f.key] : undefined;
              return (
                <TableRow key={f.key} data-testid={`feature-${f.key}`}>
                  <TableCell className="max-w-xl whitespace-normal">
                    <div className="font-medium">{f.label}</div>
                    <p className="text-sm text-muted-foreground">{f.description}</p>
                    {f.switchOn && warnings.length > 0 && <p className="mt-1 text-sm text-destructive">Etkili değil: {warnings.join(" · ")}</p>}
                  </TableCell>
                  <TableCell>
                    <Badge variant={f.effective ? "outline" : "secondary"}>{f.effective ? "Açık" : f.switchOn ? "Açık (etkili değil)" : "Kapalı"}</Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    {!f.switchOn && !f.deploymentAllowed ? (
                      <span className="text-sm text-muted-foreground">Dağıtımda kapalı</span>
                    ) : (
                      <ActionButton
                        action={setPlatformFeatureAction}
                        fields={{ feature: f.key, enabled: String(!f.switchOn) }}
                        variant={f.switchOn ? "outline" : "default"}
                        size="sm"
                        confirm={confirm ? { title: `${f.label} açılsın mı?`, description: confirm, confirmLabel: "Aç" } : undefined}
                      >
                        {f.switchOn ? "Kapat" : "Aç"}
                      </ActionButton>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
