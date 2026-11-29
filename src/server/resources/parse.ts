// Safe, bounded text extraction from teachers' uploads (Phase 7B). No "server-only": unit-tested.
//
// - The type comes from the bytes (PDF header and trailer, valid UTF-8 text), checked against the
//   file's extension; nothing else from the upload (name, browser type) is trusted.
// - PDFs are parsed by Mozilla pdf.js (v6 has no eval path) from memory: no network, no system
//   fonts, no font loading, no WebAssembly, no workers fetching files. Only text is read; nothing
//   is rendered or run. Encrypted PDFs, PDFs with scripts, attachments or XFA forms, scanned PDFs
//   without a text layer, and anything over the page, character or time budget are rejected.
import { RESOURCE_LIMITS, type ResourceKind, resourceKindFromName } from "@/lib/resources";
import { type Section, chunkSections, letterCount, markdownSections, normalizeExtractedText } from "./text";

/** A problem with the file the teacher can act on (shown as is, in Turkish). */
export class ResourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ResourceError";
  }
}

export type ParsedResource = {
  kind: ResourceKind;
  /** From the file name, for a default title. */
  baseName: string;
  pageCount: number | null;
  charCount: number;
  chunks: ReturnType<typeof chunkSections>;
};

export const PARSE_LIMITS = {
  /** Whole extraction, checked between pages. */
  timeBudgetMs: 20_000,
  /** At least this many letters overall (otherwise: scanned or empty). */
  minLetters: 200,
  /** Pages with fewer letters count as image-only. */
  minLettersPerPage: 20,
  maxChunks: 2_000,
} as const;

const UNSUPPORTED = "Yalnızca metin tabanlı PDF (en fazla 4 MB), .txt ve .md (en fazla 1 MB) dosyaları yüklenebilir.";

function latin1(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
}

function looksLikePdf(bytes: Uint8Array): boolean {
  return latin1(bytes.subarray(0, 1024)).includes("%PDF-");
}

/** Decodes UTF-8 text (BOM allowed) or explains why the file isn't usable text. */
export function decodeTextFile(bytes: Uint8Array): string {
  if (looksLikePdf(bytes)) throw new ResourceError("Bu dosya bir PDF; .pdf uzantısıyla yükleyin.");
  if (bytes.includes(0)) throw new ResourceError("Dosya düz metin değil (ikili veri içeriyor).");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ResourceError("Metin dosyası UTF-8 olarak kaydedilmeli.");
  }
  const controls = text.match(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g)?.length ?? 0;
  if (controls > Math.max(10, text.length / 100)) throw new ResourceError("Dosya düz metin değil (çok sayıda kontrol karakteri var).");
  return text;
}

// PDF features that are refused before parsing (also found by pdf.js below when the dictionaries
// are compressed): scripts, launch actions, embedded files and XFA forms.
const RISKY_PDF = /\/(JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA)(?![A-Za-z0-9#])/;
const ENCRYPTED_PDF = /\/Encrypt(?![A-Za-z0-9#])/;

const ENCRYPTED_MESSAGE = "Şifreli ya da parola korumalı PDF'ler desteklenmez. Korumasız bir kopya yükleyin.";

/** PDF pages as sections; throws ResourceError for anything not accepted. */
export async function extractPdf(bytes: Uint8Array, now: () => number = Date.now): Promise<{ sections: Section[]; pageCount: number }> {
  const raw = latin1(bytes);
  if (!raw.slice(0, 1024).includes("%PDF-") || !raw.slice(-2048).includes("%%EOF")) {
    throw new ResourceError("PDF dosyası bozuk ya da eksik görünüyor.");
  }
  if (ENCRYPTED_PDF.test(raw)) throw new ResourceError(ENCRYPTED_MESSAGE);
  if (RISKY_PDF.test(raw)) {
    throw new ResourceError("Betik (JavaScript), gömülü dosya ya da XFA formu içeren PDF'ler güvenlik nedeniyle kabul edilmez.");
  }

  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const started = now();
  // pdf.js may take ownership of the buffer: give it a copy.
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    useWasm: false,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    enableXfa: false,
    disableAutoFetch: true,
    disableStream: true,
    stopAtErrors: true,
    verbosity: 0,
  });
  try {
    let document: Awaited<typeof task.promise>;
    try {
      document = await task.promise;
    } catch (error) {
      if ((error as { name?: string }).name === "PasswordException") throw new ResourceError(ENCRYPTED_MESSAGE);
      throw new ResourceError("PDF dosyası okunamadı (bozuk ya da desteklenmeyen biçim).");
    }
    // Permission flags exist only in encrypted documents (an owner password without a user password included).
    if ((await document.getPermissions()) !== null) throw new ResourceError(ENCRYPTED_MESSAGE);
    if ((await document.getJSActions()) || (await document.getAttachments())) {
      throw new ResourceError("Betik (JavaScript), gömülü dosya ya da XFA formu içeren PDF'ler güvenlik nedeniyle kabul edilmez.");
    }
    const pageCount = document.numPages;
    if (pageCount > RESOURCE_LIMITS.maxPages) {
      throw new ResourceError(`PDF en fazla ${RESOURCE_LIMITS.maxPages} sayfa olabilir (bu dosyada ${pageCount} sayfa var).`);
    }

    const sections: Section[] = [];
    let chars = 0;
    let sparsePages = 0;
    for (let number = 1; number <= pageCount; number++) {
      if (now() - started > PARSE_LIMITS.timeBudgetMs) {
        throw new ResourceError("PDF'in işlenmesi çok uzun sürdü. Daha küçük ya da daha sade bir dosya deneyin.");
      }
      const page = await document.getPage(number);
      let content: Awaited<ReturnType<typeof page.getTextContent>>;
      try {
        content = await page.getTextContent();
      } catch {
        throw new ResourceError(`PDF'in ${number}. sayfası okunamadı.`);
      } finally {
        page.cleanup();
      }
      const text = normalizeExtractedText(
        content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join(""),
      );
      chars += text.length;
      if (chars > RESOURCE_LIMITS.maxChars) {
        throw new ResourceError("Belge çok uzun. Daha kısa bölümlere ayırıp ayrı kaynaklar olarak yükleyin.");
      }
      if (letterCount(text) < PARSE_LIMITS.minLettersPerPage) sparsePages++;
      if (text) sections.push({ page: number, heading: null, text });
    }
    const letters = sections.reduce((sum, s) => sum + letterCount(s.text), 0);
    if (letters < PARSE_LIMITS.minLetters || sparsePages > pageCount / 2) {
      throw new ResourceError(
        "Bu PDF'te yeterli seçilebilir metin yok; taranmış (görüntü) bir belge olabilir. Taranmış belgeler için metin tanıma (OCR) henüz desteklenmiyor.",
      );
    }
    return { sections, pageCount };
  } finally {
    await task.destroy().catch(() => {});
  }
}

/**
 * Checks and reads one upload. `fileName` only decides the expected kind (by extension); the
 * bytes must match it. Returns the chunks to index, or throws ResourceError.
 */
export async function parseResource(bytes: Uint8Array, fileName: string): Promise<ParsedResource> {
  const named = resourceKindFromName(fileName);
  if (!named) throw new ResourceError(UNSUPPORTED);
  const { kind, base } = named;
  if (bytes.byteLength === 0) throw new ResourceError("Dosya boş.");
  const max = kind === "pdf" ? RESOURCE_LIMITS.pdfMaxBytes : RESOURCE_LIMITS.textMaxBytes;
  if (bytes.byteLength > max) {
    throw new ResourceError(kind === "pdf" ? "PDF dosyası en fazla 4 MB olabilir." : "Metin ve Markdown dosyaları en fazla 1 MB olabilir.");
  }

  let sections: Section[];
  let pageCount: number | null = null;
  if (kind === "pdf") {
    if (!looksLikePdf(bytes)) throw new ResourceError("Dosya .pdf uzantılı ama PDF değil.");
    ({ sections, pageCount } = await extractPdf(bytes));
  } else {
    const text = decodeTextFile(bytes);
    sections = kind === "md" ? markdownSections(text) : [{ page: null, heading: null, text: normalizeExtractedText(text) }];
    if (sections.reduce((sum, s) => sum + letterCount(s.text), 0) < 50) throw new ResourceError("Dosyada kullanılabilir metin yok.");
  }

  const charCount = sections.reduce((sum, s) => sum + s.text.length, 0);
  if (charCount > RESOURCE_LIMITS.maxChars) {
    throw new ResourceError("Belge çok uzun. Daha kısa bölümlere ayırıp ayrı kaynaklar olarak yükleyin.");
  }
  const chunks = chunkSections(sections);
  if (!chunks.length) throw new ResourceError("Dosyada kullanılabilir metin yok.");
  if (chunks.length > PARSE_LIMITS.maxChunks) {
    throw new ResourceError("Belge çok uzun. Daha kısa bölümlere ayırıp ayrı kaynaklar olarak yükleyin.");
  }
  return { kind, baseName: base, pageCount, charCount, chunks };
}
