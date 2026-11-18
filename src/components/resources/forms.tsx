"use client";

import { UploadIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useId, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { FormAlert } from "@/components/forms/form-alert";
import { NativeSelect } from "@/components/forms/native-select";
import { SubmitButton } from "@/components/forms/submit-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type ActionState, initialActionState } from "@/lib/action-state";
import {
  RESOURCE_KIND_LABELS,
  RESOURCE_LIMITS,
  type ResourceKind,
  SOURCES_MODES,
  SOURCES_MODE_DESCRIPTIONS,
  SOURCES_MODE_LABELS,
  type SourcesMode,
} from "@/lib/resources";
import { renameResourceAction, updateAssignmentSourcesAction } from "@/server/actions/resources";

const ACCEPT = ".pdf,.txt,.md,.markdown,application/pdf,text/plain,text/markdown";

type UploadResponse =
  | { success: true; resource: { id: string; title: string; chunks: number; pages: number | null; version: number } }
  | { success: false; error: { message: string } };

/**
 * Uploads a new resource (or a replacement file for `resourceId`) to the teacher resource route;
 * the server checks, reads and indexes it before anything is stored.
 */
export function ResourceUploadForm({ classroomId, resourceId }: { classroomId: string; resourceId?: string }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [state, setState] = useState<ActionState>(initialActionState);
  const [pending, startTransition] = useTransition();
  const fileId = useId();
  const titleId = useId();
  const replacing = Boolean(resourceId);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get("file");
    if (file instanceof File && file.size > RESOURCE_LIMITS.pdfMaxBytes) {
      setState({ error: "Dosya en fazla 5 MB olabilir." });
      return;
    }
    startTransition(async () => {
      const url = `/api/ogretmen/siniflar/${classroomId}/kaynaklar${resourceId ? `/${resourceId}` : ""}`;
      let body: UploadResponse | null = null;
      try {
        const res = await fetch(url, { method: "POST", body: form });
        body = (await res.json().catch(() => null)) as UploadResponse | null;
      } catch {
        setState({ error: "Sunucuya ulaşılamadı. Bağlantınızı kontrol edip tekrar deneyin." });
        return;
      }
      if (!body?.success) {
        setState({ error: body?.error.message ?? "Dosya yüklenemedi. Tekrar deneyin." });
        return;
      }
      const { resource } = body;
      const message = replacing
        ? `Dosya değiştirildi (sürüm ${resource.version}, ${resource.chunks} parça). Eski parçalar artık kullanılmaz.`
        : `“${resource.title}” yüklendi: ${resource.chunks} parça${resource.pages ? `, ${resource.pages} sayfa` : ""}. Ödevlerde seçebilirsiniz.`;
      setState({ success: message });
      toast.success(message);
      formRef.current?.reset();
      router.refresh();
    });
  }

  return (
    <form ref={formRef} onSubmit={submit} className="grid gap-3" data-testid={replacing ? "resource-replace-form" : "resource-upload-form"}>
      <FormAlert state={state} />
      {!replacing && (
        <div className="grid gap-1.5">
          <Label htmlFor={titleId}>Başlık (öğrenciler kaynak gösterilirken görür; boş bırakırsanız dosya adı kullanılır)</Label>
          <Input id={titleId} name="title" maxLength={RESOURCE_LIMITS.titleMax} placeholder="Örn. Işığın kırılması ders notu" />
        </div>
      )}
      <div className="grid gap-1.5">
        <Label htmlFor={fileId}>
          {replacing ? "Yeni dosya" : "Dosya"} (metin tabanlı PDF en fazla 5 MB; .txt veya .md en fazla 1 MB)
        </Label>
        <input
          id={fileId}
          name="file"
          type="file"
          required
          accept={ACCEPT}
          className="text-sm file:mr-3 file:rounded-md file:border file:bg-background file:px-3 file:py-1.5 file:text-sm"
        />
      </div>
      <div>
        <Button type="submit" disabled={pending} aria-busy={pending} variant={replacing ? "outline" : "default"}>
          <UploadIcon aria-hidden />
          {pending ? "Dosya okunuyor…" : replacing ? "Dosyayı değiştir" : "Yükle"}
        </Button>
      </div>
    </form>
  );
}

export function RenameResourceForm({ resourceId, title }: { resourceId: string; title: string }) {
  const [state, formAction] = useActionState(renameResourceAction, initialActionState);
  const id = useId();
  return (
    <form action={formAction} className="grid gap-2">
      <FormAlert state={state} />
      <input type="hidden" name="resourceId" value={resourceId} />
      <Label htmlFor={id}>Başlık</Label>
      <div className="flex flex-wrap gap-2">
        <Input id={id} name="title" defaultValue={title} maxLength={RESOURCE_LIMITS.titleMax} required className="min-w-64 flex-1" />
        <SubmitButton variant="outline">Kaydet</SubmitButton>
      </div>
    </form>
  );
}

/** Which class resources this assignment's persona may use, and how. */
export function AssignmentSourcesForm({
  assignmentId,
  revision,
  mode,
  resources,
  selectedIds,
}: {
  assignmentId: string;
  revision: number;
  mode: SourcesMode;
  resources: { id: string; title: string; kind: ResourceKind; chunkCount: number; archivedAt: Date | null }[];
  selectedIds: string[];
}) {
  const [state, formAction] = useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await updateAssignmentSourcesAction(assignmentId, revision, prev, formData);
    if (result.success) toast.success(result.success);
    return result;
  }, initialActionState);
  const [current, setCurrent] = useState<SourcesMode>(mode);
  const selectId = useId();
  const selected = new Set(selectedIds);

  return (
    <form action={formAction} className="grid gap-3" data-testid="assignment-sources-form">
      <FormAlert state={state} />
      <div className="grid gap-1.5">
        <Label htmlFor={selectId}>Kaynak kullanımı</Label>
        <NativeSelect
          id={selectId}
          name="sourcesMode"
          value={current}
          onChange={(event) => setCurrent(event.target.value as SourcesMode)}
          className="max-w-sm"
        >
          {SOURCES_MODES.map((m) => (
            <option key={m} value={m}>
              {SOURCES_MODE_LABELS[m]}
            </option>
          ))}
        </NativeSelect>
        <p className="text-xs text-muted-foreground">{SOURCES_MODE_DESCRIPTIONS[current]}</p>
      </div>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Bu ödevde kullanılabilecek kaynaklar</legend>
        {resources.length === 0 && <p className="text-sm text-muted-foreground">Bu sınıfta henüz kaynak yok.</p>}
        {resources.map((r) => (
          <label key={r.id} className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="resourceId" value={r.id} defaultChecked={selected.has(r.id)} className="mt-1" />
            <span>
              {r.title}
              <span className="text-muted-foreground">
                {" "}
                · {RESOURCE_KIND_LABELS[r.kind]} · {r.chunkCount} parça
                {r.archivedAt && " · arşivlenmiş (arşivden çıkarılana kadar kullanılmaz)"}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <div>
        <SubmitButton>Kaynak ayarlarını kaydet</SubmitButton>
      </div>
    </form>
  );
}
