import { BotIcon, ShieldCheckIcon } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { AgentPolicyForm } from "@/components/agent/forms";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getAgentAdministration } from "@/server/queries/agent";

export const metadata: Metadata = { title: "Öğretmen denetimli ajan" };

export default function AgentAdminPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AgentAdmin />
    </Suspense>
  );
}

async function AgentAdmin() {
  const data = await getAgentAdministration();
  return (
    <div className="grid gap-6">
      <PageHeader title="Öğretmen denetimli ajan" description="Platform anahtarı, günlük bütçeler ve karar başına sınırlar. Anahtar varsayılan olarak açıktır; Özellikler sayfasından da değiştirilebilir." />
      <Alert>
        <ShieldCheckIcon />
        <AlertDescription>
          Ajan yalnızca nasıl yardım edileceğine karar verir: öğretmenin izin verdiği salt okunur araçlarla (kaynaklar, sonuç
          özeti, mini değerlendirmeler) bir öğretim stratejisi seçer; yanıtı yine sabit persona yazar. Not değiştiremez, ödev ya
          da değerlendirme yayımlayamaz, değerlendirme gönderemez, profil değiştiremez. Bir sınıfta kullanılması için ayrıca
          öğretmenin sınıfı ve ödevi açıp yapılandırması gerekir. Gerçek öğrencilerle kullanım için okul izni gerekir.
        </AlertDescription>
      </Alert>
      {!data.deploymentAllowed && (
        <p className="text-sm text-muted-foreground" data-testid="agent-deployment-off">
          Bu dağıtımda ajan AGENTIC_ENABLED=0 ile kapatılmış; anahtar açılamaz.
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BotIcon className="size-4" aria-hidden />
            Platform anahtarı ve bütçeler
          </CardTitle>
          <CardDescription>
            Bütçe ya da karar başına sınır dolunca ajan çalışmaz, sabit persona her zamanki gibi yanıt verir. Gerçek Claude
            planlaması kapalıdır (kurala dayalı planlayıcı kullanılır). Son 30 gün: {data.runs.total} ajan kararı
            ({data.runs.failed} başarısız), {data.decisions.adapted} uyarlama, {data.decisions.fallback} sabit personaya dönüş; ajanı
            açık sınıf sayısı {data.classesEnabled}.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AgentPolicyForm policy={data.policy} />
        </CardContent>
      </Card>
    </div>
  );
}
