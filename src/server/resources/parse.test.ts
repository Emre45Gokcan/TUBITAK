import { describe, expect, it } from "vitest";
import { ResourceError, extractPdf, parseResource } from "./parse";
import { refractionPdf, riskyTestPdfs, testPdf } from "./test-pdfs";

const encoder = new TextEncoder();
const LINES = [
  "Işığın kırılması: ışık bir ortamdan diğerine geçerken yön değiştirir.",
  "Kırılma indisi n = c / v ile hesaplanır. Suyun kırılma indisi yaklaşık 1,33 alınır.",
  "Bu satırlar yalnızca test için yazılmış sentetik bir ders notudur ve gerçek kişi içermez.",
];

async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ResourceError) return error.message;
    throw error;
  }
  throw new Error("expected a ResourceError");
}

describe("PDF extraction", () => {
  it("reads Turkish text page by page and chunks it with page numbers", async () => {
    const parsed = await parseResource(refractionPdf(3), "Işık notları.pdf");
    expect(parsed).toMatchObject({ kind: "pdf", baseName: "Işık notları", pageCount: 3 });
    expect(parsed.chunks.map((c) => c.page)).toEqual([1, 2, 3]);
    expect(parsed.chunks[0].content).toContain("Işığın Kırılması");
    expect(parsed.chunks[1].content).toContain("Snell yasası");
  });

  it("refuses encrypted PDFs, also when the /Encrypt key is spelled with escapes (found by pdf.js)", async () => {
    const risky = riskyTestPdfs(LINES);
    expect(await rejection(parseResource(risky.encrypted, "a.pdf"))).toMatch(/Şifreli/);
    expect(await rejection(extractPdf(risky.hiddenEncrypt))).toMatch(/Şifreli/);
  });

  it("refuses scripts and attachments, also when hidden from a byte scan", async () => {
    const risky = riskyTestPdfs(LINES);
    for (const bytes of [risky.script, risky.hiddenScript, risky.attachment]) {
      expect(await rejection(parseResource(bytes, "a.pdf"))).toMatch(/JavaScript|gömülü/);
    }
  });

  it("refuses scanned (image-only) PDFs and mostly empty ones", async () => {
    expect(await rejection(parseResource(testPdf([[], [], [LINES[0]]]), "taranmis.pdf"))).toMatch(/OCR/);
    expect(await rejection(parseResource(testPdf([["Kısa."]]), "bos.pdf"))).toMatch(/OCR/);
  });

  it("refuses truncated, malformed and disguised files", async () => {
    const good = refractionPdf(1);
    expect(await rejection(parseResource(good.slice(0, good.length - 40), "kesik.pdf"))).toMatch(/bozuk/);
    expect(await rejection(parseResource(encoder.encode("%PDF-1.4\nçöp veri\n%%EOF\n"), "cop.pdf"))).toMatch(/okunamadı/);
    expect(await rejection(parseResource(encoder.encode("düz metin ".repeat(20)), "sahte.pdf"))).toMatch(/PDF değil/);
    expect(await rejection(parseResource(good, "gizli.txt"))).toMatch(/\.pdf uzantısıyla/);
  });

  it("refuses too many pages and stops when the time budget runs out", async () => {
    const many = testPdf(Array.from({ length: 301 }, () => ["Sayfa."]));
    expect(await rejection(parseResource(many, "uzun.pdf"))).toMatch(/en fazla 300 sayfa/);
    let clock = 0;
    const slow = () => (clock += 15_000);
    expect(await rejection(extractPdf(refractionPdf(3), slow))).toMatch(/çok uzun sürdü/);
  });

  it("enforces the size limits before parsing", async () => {
    const big = new Uint8Array(4 * 1024 * 1024 + 1);
    expect(await rejection(parseResource(big, "buyuk.pdf"))).toMatch(/4 MB/);
    expect(await rejection(parseResource(new Uint8Array(1024 * 1024 + 1).fill(97), "buyuk.md"))).toMatch(/1 MB/);
    expect(await rejection(parseResource(new Uint8Array(0), "bos.txt"))).toMatch(/boş/);
  });
});

describe("text and Markdown files", () => {
  it("reads UTF-8 text (with or without BOM) and Markdown sections", async () => {
    const txt = await parseResource(new Uint8Array([0xef, 0xbb, 0xbf, ...encoder.encode(LINES.join("\n"))]), "notlar.txt");
    expect(txt).toMatchObject({ kind: "txt", pageCount: null });
    expect(txt.chunks[0].content.startsWith("Işığın kırılması")).toBe(true);
    const md = await parseResource(encoder.encode(`# Kırılma\n${LINES.join("\n")}\n## Snell\n${LINES[1]}`), "ders.markdown");
    expect(md.kind).toBe("md");
    expect(md.chunks.map((c) => c.heading)).toEqual(["Kırılma", "Snell"]);
  });

  it("refuses unsupported types, non-UTF-8 text and binary data", async () => {
    expect(await rejection(parseResource(encoder.encode("x"), "slayt.docx"))).toMatch(/Yalnızca/);
    expect(await rejection(parseResource(encoder.encode("x"), "uzantisiz"))).toMatch(/Yalnızca/);
    expect(await rejection(parseResource(new Uint8Array([0x49, 0xfe, 0x6b, 0x20, 0x61]), "eski.txt"))).toMatch(/UTF-8/);
    expect(await rejection(parseResource(new Uint8Array([0x61, 0x00, 0x62]), "ikili.txt"))).toMatch(/ikili/);
    expect(await rejection(parseResource(encoder.encode("   \n  .  "), "bos.md"))).toMatch(/kullanılabilir metin yok/);
  });
});
