// Synthetic PDFs for tests only (never used by the app): hand-written PDF 1.4 files with
// Helvetica text, including Turkish letters via a /Differences encoding, plus variants that the
// parser must refuse (encrypted, scripted, attached files, image-only, truncated).

// Glyph names for letters outside WinAnsi; pdf.js maps them back to Unicode.
const EXTRA_GLYPHS: Record<string, [number, string]> = {
  ş: [0x80, "scedilla"],
  Ş: [0x81, "Scedilla"],
  ğ: [0x82, "gbreve"],
  Ğ: [0x83, "Gbreve"],
  ı: [0x84, "dotlessi"],
  İ: [0x85, "Idotaccent"],
};

function pdfString(text: string): string {
  let out = "";
  for (const ch of text) {
    const extra = EXTRA_GLYPHS[ch];
    if (extra) out += `\\${extra[0].toString(8)}`;
    else if (ch === "(" || ch === ")" || ch === "\\") out += `\\${ch}`;
    else {
      const code = ch.charCodeAt(0);
      // Latin-1 letters (ç, ö, ü …) are the same in WinAnsi.
      out += code < 128 ? ch : code < 256 ? `\\${code.toString(8)}` : "?";
    }
  }
  return out;
}

export type TestPdfOptions = {
  /** Text in the catalog dictionary (e.g. a JavaScript name tree). */
  catalogExtra?: string;
  /** Text in the trailer dictionary (e.g. an /Encrypt reference). */
  trailerExtra?: string;
  /** Extra indirect objects, numbered after the built-in ones (referenced from the extras). */
  extraObjects?: string[];
  /** Cut the file to this many bytes (a truncated upload). */
  truncateTo?: number;
};

/**
 * A PDF with one page per entry; each page shows its lines of text. An empty array draws only a
 * filled rectangle (no text layer, like a scanned page).
 */
export function testPdf(pages: string[][], options: TestPdfOptions = {}): Uint8Array {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body);
  const differences = Object.values(EXTRA_GLYPHS)
    .map(([, name]) => `/${name}`)
    .join(" ");
  add(
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [128 ${differences}] >> >>`,
  );
  const pagesObject = 1 + pages.length * 2 + 1;
  const pageObjects: number[] = [];
  for (const lines of pages) {
    const stream = lines.length
      ? `BT /F1 11 Tf 50 760 Td 14 TL ${lines.map((line) => `(${pdfString(line)}) '`).join(" ")} ET`
      : "0.5 g 50 50 500 700 re f";
    add(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
    const contentObject = objects.length;
    add(
      `<< /Type /Page /Parent ${pagesObject} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 1 0 R >> >> /Contents ${contentObject} 0 R >>`,
    );
    pageObjects.push(objects.length);
  }
  add(`<< /Type /Pages /Kids [${pageObjects.map((n) => `${n} 0 R`).join(" ")}] /Count ${pageObjects.length} >>`);
  add(`<< /Type /Catalog /Pages ${pagesObject} 0 R ${options.catalogExtra ?? ""}>>`);
  const catalogObject = objects.length;
  for (const extra of options.extraObjects ?? []) add(extra);

  let body = "%PDF-1.4\n%âãÏÓ\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(body, "latin1"));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, "latin1");
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  body += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogObject} 0 R /ID [<0123456789abcdef0123456789abcdef> <0123456789abcdef0123456789abcdef>] ${options.trailerExtra ?? ""}>>\n`;
  body += `startxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(Buffer.from(body, "latin1"));
  return options.truncateTo ? bytes.slice(0, options.truncateTo) : bytes;
}

/** Object number the first `extraObjects` entry gets for a document with `pageCount` pages. */
export function firstExtraObject(pageCount: number): number {
  // font + (content, page) per page + pages + catalog, then the extras.
  return 1 + pageCount * 2 + 2 + 1;
}

const HEX32 = "<" + "00".repeat(32) + ">";

/**
 * Variants the parser must refuse. `hiddenEncrypt` and `hiddenScript` spell their key names with
 * #xx escapes, so only pdf.js (not the byte scan) can find them.
 */
export function riskyTestPdfs(lines: string[]) {
  const pages = [lines];
  const extra = firstExtraObject(1);
  return {
    encrypted: testPdf(pages, {
      trailerExtra: `/Encrypt ${extra} 0 R`,
      extraObjects: [`<< /Filter /Standard /V 1 /R 2 /Length 40 /O ${HEX32} /U ${HEX32} /P -4 >>`],
    }),
    hiddenEncrypt: testPdf(pages, {
      trailerExtra: `/#45ncrypt ${extra} 0 R`,
      extraObjects: [`<< /Filter /Standard /V 1 /R 2 /Length 40 /O ${HEX32} /U ${HEX32} /P -4 >>`],
    }),
    script: testPdf(pages, { catalogExtra: "/Names << /JavaScript << /Names [(a) << /S /JavaScript /JS (app.alert(1)) >>] >> >> " }),
    hiddenScript: testPdf(pages, {
      catalogExtra: "/Names << /#4Aava#53cript << /Names [(a) << /S /#4Aava#53cript /#4AS (app.alert(1)) >>] >> >> ",
    }),
    attachment: testPdf(pages, {
      catalogExtra: `/Names << /EmbeddedFiles << /Names [(not.txt) ${extra} 0 R] >> >> `,
      extraObjects: [`<< /Type /Filespec /F (not.txt) /EF << /F ${extra + 1} 0 R >> >>`, "<< /Length 5 >>\nstream\nhello\nendstream"],
    }),
  };
}

/** A teaching text about refraction, about `pages` pages long (synthetic content). */
export function refractionPdf(pages = 2, marker = "") {
  const content = [
    [
      `Işığın Kırılması${marker ? ` ${marker}` : ""}`,
      "Işık bir ortamdan başka bir ortama geçerken hızı değişir ve yönü kırılır.",
      "Kırılma indisi n, ışığın boşluktaki hızının ortamdaki hızına oranıdır: n = c / v.",
      "Suyun kırılma indisi yaklaşık 1,33, camın kırılma indisi yaklaşık 1,5 alınır.",
    ],
    [
      "Snell Yasası",
      "Gelme açısı ile kırılma açısı arasındaki ilişki Snell yasası ile verilir: n1 sin a1 = n2 sin a2.",
      "Işık az yoğun ortamdan çok yoğun ortama geçerken normale yaklaşır.",
      "Tam yansıma, ışık çok yoğun ortamdan az yoğun ortama sınır açısından büyük açıyla gelince olur.",
    ],
    [
      "Mercekler",
      "İnce kenarlı mercekler ışığı toplar, kalın kenarlı mercekler ışığı dağıtır.",
      "Odak uzaklığı merceğin kırılma indisine ve yüzeylerinin eğriliğine bağlıdır.",
    ],
  ];
  return testPdf(Array.from({ length: pages }, (_, i) => content[i % content.length]));
}
