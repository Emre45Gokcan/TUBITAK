// Teacher-owned learning resources (Phase 7B). Client-safe: limits, labels, small helpers.

export const RESOURCE_KINDS = ["pdf", "txt", "md"] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];

export const RESOURCE_KIND_LABELS: Record<ResourceKind, string> = {
  pdf: "PDF",
  txt: "Metin (.txt)",
  md: "Markdown (.md)",
};

export const RESOURCE_LIMITS = {
  /** Text-based PDFs. 4 MB, so the multipart body stays under Vercel's 4.5 MB request limit. */
  pdfMaxBytes: 4 * 1024 * 1024,
  /** Plain text and Markdown. */
  textMaxBytes: 1024 * 1024,
  maxPages: 300,
  /** Extracted characters per resource (about 300 dense pages). */
  maxChars: 1_000_000,
  /** Resources per class, archived ones included. */
  maxPerClass: 40,
  /** Resources one assignment may use. */
  maxPerAssignment: 20,
  titleMax: 160,
  /** Uploads and replacements per teacher per hour. */
  uploadsPerHour: 30,
} as const;

export const SOURCES_MODES = ["off", "prefer", "only"] as const;
export type SourcesMode = (typeof SOURCES_MODES)[number];

export const SOURCES_MODE_LABELS: Record<SourcesMode, string> = {
  off: "Kapalı",
  prefer: "Kaynaklara öncelik ver",
  only: "Yalnızca kaynaklara dayan",
};

export const SOURCES_MODE_DESCRIPTIONS: Record<SourcesMode, string> = {
  off: "Robot bu ödevde yüklediğiniz materyalleri kullanmaz.",
  prefer:
    "Sunucu, öğrencinin mesajıyla eşleşen parçaları seçtiğiniz materyallerden bulup robota verir. Robot açıklamasını bunlara dayandırır; parçalar yetmezse genel bilgisiyle yardım eder ve bunu belirtir.",
  only:
    "Sunucu eşleşen parçaları robota verir; robottan konu anlatımını bu parçalarla sınırlamasını ve kapsanmayan sorularda bunu söylemesini ister.",
};

/** The retrieval rule, in words a teacher can check. */
export const RETRIEVAL_RULE =
  "Bir parça, öğrencinin mesajındaki anlamlı kelimelerden en az ikisini (mesajda tek anlamlı kelime varsa onu) içerirse seçilir; en fazla 4 parça gönderilir. Eşleşen parça yoksa robota kaynak verilmez ve yanıtta kaynak gösterilmez.";

export const RETRIEVAL_LIMITS = {
  /** Chunks sent to the model per turn. */
  maxChunks: 4,
  /** Candidates read from the database before the matching rule is applied. */
  candidates: 12,
  /** Search words taken from a message. */
  maxTerms: 12,
  /** Excerpt shown to students under a reply. */
  excerptChars: 280,
} as const;

/** "Işık notları.pdf" → { kind: "pdf", base: "Işık notları" }; null for anything unsupported. */
export function resourceKindFromName(name: string): { kind: ResourceKind; base: string } | null {
  const match = /^(.*)\.([A-Za-z0-9]+)$/.exec(name.trim());
  if (!match) return null;
  const extension = match[2].toLowerCase();
  const kind: ResourceKind | null =
    extension === "pdf" ? "pdf" : extension === "txt" ? "txt" : extension === "md" || extension === "markdown" ? "md" : null;
  return kind ? { kind, base: match[1] } : null;
}

/** A title from the file name when the teacher leaves it empty (path parts, controls and extra spaces removed). */
export function titleFromFileName(base: string): string {
  const name = base.split(/[\\/]/).pop() ?? "";
  const cleaned = name.replace(/[\u0000-\u001f\u007f<>"`]/g, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  return cleaned.slice(0, RESOURCE_LIMITS.titleMax) || "Adsız kaynak";
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toLocaleString("tr-TR", { maximumFractionDigits: 0 })} KB`;
  return `${(bytes / 1024 / 1024).toLocaleString("tr-TR", { maximumFractionDigits: 1 })} MB`;
}

/** A source shown under a robot reply: title, page/section and a short excerpt; never a file or URL. */
export type CitedSource = {
  label: string;
  title: string;
  page: number | null;
  heading: string | null;
  excerpt: string;
};

export function sourceLocation(source: Pick<CitedSource, "page" | "heading">): string | null {
  if (source.page) return `s. ${source.page}`;
  return source.heading || null;
}
