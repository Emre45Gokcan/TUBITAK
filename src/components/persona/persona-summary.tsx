import { Badge } from "@/components/ui/badge";
import {
  ANSWER_POLICY_LABELS,
  AVATAR_LABELS,
  LANGUAGE_LABELS,
  METHOD_LABELS,
  PERSONA_FIELD_LABELS,
  type PersonaConfig,
  QUESTION_FREQUENCY_LABELS,
  RESPONSE_LENGTH_LABELS,
  SUBJECT_LABELS,
  TONE_LABELS,
  gradeRangeLabel,
} from "@/lib/persona";

export type PersonaStatus = "draft" | "published" | "archived";

export function PersonaStatusBadge({ status, version }: { status: PersonaStatus; version?: number | null }) {
  if (status === "archived") return <Badge variant="secondary">Arşivlendi</Badge>;
  if (status === "published") return <Badge variant="outline">Yayımlandı{version ? ` · sürüm ${version}` : ""}</Badge>;
  return <Badge variant="secondary">Taslak</Badge>;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-line break-words">{children || <span className="text-muted-foreground">—</span>}</dd>
    </>
  );
}

/** Read-only view of a persona config: character, teaching strategy and scope as separate parts. */
export function PersonaSummary({ config }: { config: PersonaConfig }) {
  const { character, teaching, scope } = config;
  const list = "grid grid-cols-[minmax(8rem,auto)_1fr] gap-x-4 gap-y-1.5 text-sm";
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <section className="grid content-start gap-2" aria-labelledby="summary-character">
        <h3 id="summary-character" className="text-sm font-semibold">Karakter</h3>
        <dl className={list}>
          <Row label="Ad">{character.name}</Row>
          <Row label="Açıklama">{character.description}</Row>
          <Row label="Görünüm">{AVATAR_LABELS[character.avatar]}</Row>
          <Row label="Ses">{character.voice}</Row>
          <Row label="Ton">{TONE_LABELS[character.tone]}</Row>
          <Row label="Dil">{LANGUAGE_LABELS[character.language]}</Row>
          <Row label="Kişilik">{character.personality}</Row>
        </dl>
      </section>
      <section className="grid content-start gap-2" aria-labelledby="summary-teaching">
        <h3 id="summary-teaching" className="text-sm font-semibold">Öğretim stratejisi</h3>
        <dl className={list}>
          <Row label="Yöntem">{METHOD_LABELS[teaching.method].label}</Row>
          <Row label="Öğrenme hedefi">{teaching.learningGoal}</Row>
          <Row label="İpucu sınırı">{String(teaching.hintLimit)}</Row>
          <Row label="Cevap politikası">{ANSWER_POLICY_LABELS[teaching.answerPolicy]}</Row>
          <Row label="Soru sıklığı">{QUESTION_FREQUENCY_LABELS[teaching.questionFrequency]}</Row>
          <Row label="Yanıt uzunluğu">{RESPONSE_LENGTH_LABELS[teaching.responseLength]}</Row>
          <Row label="Ek talimat">{teaching.teacherInstructions}</Row>
        </dl>
      </section>
      <section className="grid content-start gap-2" aria-labelledby="summary-scope">
        <h3 id="summary-scope" className="text-sm font-semibold">Kapsam</h3>
        <dl className={list}>
          <Row label="Dersler">{scope.subjects.map((s) => SUBJECT_LABELS[s]).join(", ")}</Row>
          <Row label="Sınıf düzeyi">{gradeRangeLabel(scope)}</Row>
          <Row label="Konu">{scope.topic}</Row>
        </dl>
      </section>
    </div>
  );
}

/** Human-readable audit entries for a persona's change log. */
export function describePersonaEvent(action: string, details: Record<string, unknown>): string {
  switch (action) {
    case "persona.create": {
      const from = typeof details.copiedFrom === "string" ? details.copiedFrom : null;
      if (from?.startsWith("template:")) return "Hazır personadan oluşturuldu";
      if (from?.startsWith("persona:")) return "Başka bir personadan kopyalandı";
      return "Oluşturuldu";
    }
    case "persona.update": {
      const fields = Array.isArray(details.fields) ? (details.fields as string[]) : [];
      const labels = fields.map((f) => PERSONA_FIELD_LABELS[f as keyof typeof PERSONA_FIELD_LABELS] ?? f);
      return labels.length ? `Taslak düzenlendi: ${labels.join(", ")}` : "Taslak düzenlendi";
    }
    case "persona.publish":
      return `Sürüm ${String(details.version ?? "?")} yayımlandı`;
    case "persona.archive":
      return "Arşivlendi";
    case "persona.restore":
      return "Arşivden çıkarıldı";
    default:
      return action;
  }
}
