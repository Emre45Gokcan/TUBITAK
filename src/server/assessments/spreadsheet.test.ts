import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { SPREADSHEET_LIMITS, SpreadsheetError, readCsv, readXlsx, writeCsv, writeXlsx } from "./spreadsheet";

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const CONTENT_TYPES =
  '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>';

/** A hand-made .xlsx, the way Excel and other writers lay it out (shared strings, styles, prefixes). */
function xlsx(sheetData: string, options: { shared?: string[]; workbookPr?: string; contentTypes?: string; extra?: Record<string, string>; prefix?: string } = {}) {
  const p = options.prefix ?? "";
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(options.contentTypes ?? CONTENT_TYPES),
    "xl/workbook.xml": strToU8(
      `<?xml version="1.0"?><${p}workbook ${NS.replace("xmlns=", p ? `xmlns:${p.slice(0, -1)}=` : "xmlns=")} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${options.workbookPr ?? ""}<${p}sheets><${p}sheet name="Sonuçlar" sheetId="1" r:id="rId7"/></${p}sheets></${p}workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sayfa1.xml"/></Relationships>',
    ),
    "xl/worksheets/sayfa1.xml": strToU8(
      `<?xml version="1.0"?><${p}worksheet ${NS.replace("xmlns=", p ? `xmlns:${p.slice(0, -1)}=` : "xmlns=")}><${p}sheetData>${sheetData}</${p}sheetData></${p}worksheet>`,
    ),
  };
  if (options.shared) {
    files["xl/sharedStrings.xml"] = strToU8(
      `<?xml version="1.0"?><sst ${NS} count="${options.shared.length}">${options.shared.join("")}</sst>`,
    );
  }
  for (const [name, content] of Object.entries(options.extra ?? {})) files[name] = strToU8(content);
  return zipSync(files);
}

function rejects(run: () => unknown, message: RegExp) {
  expect(run).toThrow(SpreadsheetError);
  expect(run).toThrow(message);
}

describe("readXlsx", () => {
  it("reads what writeXlsx writes (round trip, Turkish text, numbers)", () => {
    const bytes = writeXlsx("Sonuçlar", [
      ["student_id", "student_name", "score"],
      ["s-1", "Çağrı Öztürk <ş&ü>", 85.5],
    ]);
    const sheet = readXlsx(bytes);
    expect(sheet.date1904).toBe(false);
    expect(sheet.rows).toEqual([
      [
        { kind: "string", value: "student_id" },
        { kind: "string", value: "student_name" },
        { kind: "string", value: "score" },
      ],
      [{ kind: "string", value: "s-1" }, { kind: "string", value: "Çağrı Öztürk <ş&ü>" }, { kind: "number", value: 85.5 }],
    ]);
  });

  it("reads shared and rich strings, gaps, booleans, errors, and the 1904 date flag; formulas are flagged, not evaluated", () => {
    const bytes = xlsx(
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>' +
        '<row r="3"><c r="A3"><v>45000</v></c><c r="B3" t="b"><v>1</v></c><c r="C3" t="e"><v>#DIV/0!</v></c>' +
        '<c r="D3"><f>SUM(A1:A2)</f><v>99</v></c><c r="E3" t="str"><v>&amp;metin</v></c><c r="F3" t="inlineStr"><is><t>satır içi</t></is></c></row>',
      {
        shared: ["<si><t>student_id</t></si>", '<si><r><t>Kon</t></r><r><t xml:space="preserve">u</t></r><rPh><t>x</t></rPh></si>'],
        workbookPr: '<workbookPr date1904="1"/>',
      },
    );
    const sheet = readXlsx(bytes);
    expect(sheet.date1904).toBe(true);
    expect(sheet.rows[0]).toEqual([{ kind: "string", value: "student_id" }, { kind: "empty" }, { kind: "string", value: "Konu" }]);
    expect(sheet.rows[1]).toEqual([]);
    expect(sheet.rows[2]).toEqual([
      { kind: "number", value: 45000 },
      { kind: "boolean", value: true },
      { kind: "error" },
      { kind: "formula" },
      { kind: "string", value: "&metin" },
      { kind: "string", value: "satır içi" },
    ]);
  });

  it("reads namespace-prefixed parts (x:row, x:c) and trims trailing empty rows", () => {
    const bytes = xlsx('<x:row r="1"><x:c r="A1" t="inlineStr"><x:is><x:t>a</x:t></x:is></x:c></x:row><x:row r="2"/>', { prefix: "x:" });
    expect(readXlsx(bytes).rows).toEqual([[{ kind: "string", value: "a" }]]);
  });

  it("refuses macro-enabled workbooks (content type or VBA part)", () => {
    rejects(() => readXlsx(xlsx("", { contentTypes: CONTENT_TYPES.replace("sheet.main+xml", "sheet.macroEnabled.main+xml") })), /Makro/);
    rejects(() => readXlsx(xlsx("", { extra: { "xl/vbaProject.bin": "VBA" } })), /Makro/);
  });

  it("refuses document type declarations (no entity expansion)", () => {
    const bytes = xlsx('<row r="1"><c r="A1" t="inlineStr"><is><t>&lol;</t></is></c></row>', {
      extra: {},
      shared: ['<!DOCTYPE lolz [<!ENTITY lol "lol">]><si><t>x</t></si>'],
    });
    rejects(() => readXlsx(bytes), /desteklenmeyen XML/);
  });

  it("refuses non-zip data, files over the size limit, missing parts and truncated sheets", () => {
    rejects(() => readXlsx(strToU8("student_id;score\n1;2")), /geçerli bir \.xlsx/);
    const big = new Uint8Array(SPREADSHEET_LIMITS.maxFileBytes + 1);
    big.set([0x50, 0x4b, 0x03, 0x04]);
    rejects(() => readXlsx(big), /512 KB/);
    rejects(() => readXlsx(zipSync({ "a.txt": strToU8("x") })), /geçerli bir \.xlsx/);
    const truncated = zipSync({
      "[Content_Types].xml": strToU8(CONTENT_TYPES),
      "xl/workbook.xml": strToU8(`<workbook ${NS}><sheets><sheet name="a" sheetId="1"/></sheets></workbook>`),
      "xl/worksheets/sheet1.xml": strToU8(`<worksheet ${NS}><sheetData><row r="1"><c r="A1"><v>1</v></c></row>`),
    });
    rejects(() => readXlsx(truncated), /eksik ya da bozuk/);
  });

  it("refuses zip bombs: a part declaring more than the limit", () => {
    const huge = new Uint8Array(SPREADSHEET_LIMITS.maxPartBytes + 1);
    const bytes = zipSync(
      { "[Content_Types].xml": strToU8(CONTENT_TYPES), "xl/workbook.xml": strToU8("<workbook/>"), "xl/worksheets/sheet1.xml": huge },
      { level: 9 },
    );
    expect(bytes.length).toBeLessThan(SPREADSHEET_LIMITS.maxFileBytes);
    rejects(() => readXlsx(bytes), /çok büyük/);
  });

  it("enforces the row and column limits", () => {
    const rows = Array.from({ length: SPREADSHEET_LIMITS.maxRows + 1 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}"><v>1</v></c></row>`).join("");
    rejects(() => readXlsx(xlsx(rows)), /en fazla 2000 veri satırı/);
    rejects(() => readXlsx(xlsx('<row r="1"><c r="AF1"><v>1</v></c></row>')), /en fazla 30 sütun/);
  });
});

describe("readCsv", () => {
  it("reads semicolon files with a BOM, quotes, embedded separators, line breaks and escaped quotes", () => {
    const text = '﻿student_id;topic;score\r\ns-1;"Eğim; doğru";"85,5"\r\ns-2;"çok\nsatırlı ""tırnak""";=1+2\r\n\r\n';
    expect(readCsv(strToU8(text)).rows).toEqual([
      [
        { kind: "string", value: "student_id" },
        { kind: "string", value: "topic" },
        { kind: "string", value: "score" },
      ],
      [{ kind: "string", value: "s-1" }, { kind: "string", value: "Eğim; doğru" }, { kind: "string", value: "85,5" }],
      // "=1+2" is just text: CSV content is never evaluated.
      [{ kind: "string", value: "s-2" }, { kind: "string", value: 'çok\nsatırlı "tırnak"' }, { kind: "string", value: "=1+2" }],
    ]);
  });

  it("reads comma files and empty cells", () => {
    expect(readCsv(strToU8("a,b,c\n1,,3\n")).rows[1]).toEqual([
      { kind: "string", value: "1" },
      { kind: "empty" },
      { kind: "string", value: "3" },
    ]);
  });

  it("refuses non-UTF-8 text, binary data and unclosed quotes", () => {
    rejects(() => readCsv(new Uint8Array([0x61, 0x3b, 0xfe, 0xff, 0xfd])), /UTF-8/);
    rejects(() => readCsv(strToU8("a;b\u0000c")), /metin \(CSV\)/);
    rejects(() => readCsv(strToU8('a;b\n"açık;2')), /kapanmamış/);
  });

  it("enforces the row, column and cell limits", () => {
    rejects(() => readCsv(strToU8("a\n".repeat(SPREADSHEET_LIMITS.maxRows + 2))), /en fazla 2000 veri satırı/);
    rejects(() => readCsv(strToU8(`${Array.from({ length: 31 }, (_, i) => `c${i}`).join(";")}\n`)), /en fazla 30 sütun/);
    rejects(() => readCsv(strToU8(`a\n${"x".repeat(SPREADSHEET_LIMITS.maxCellChars + 1)}\n`)), /karakterden uzun/);
  });
});

describe("writeCsv", () => {
  it("writes UTF-8 with a BOM and semicolons, and neutralises formula-like text", () => {
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(writeCsv([["ad", "not"], ["=HYPERLINK(\"x\")", "+90"], ["@sum", "a;b"], ["-1", 5]]));
    expect(text.startsWith("﻿ad;not\r\n")).toBe(true);
    expect(text).toContain(`"'=HYPERLINK(""x"")";'+90`);
    expect(text).toContain(`'@sum;"a;b"`);
    // Numbers are numbers; only text gets the apostrophe.
    expect(text).toContain("'-1;5");
    // And it reads back (the apostrophe stays visible as text).
    expect(readCsv(writeCsv([["a"], ["=1"]])).rows[1]).toEqual([{ kind: "string", value: "'=1" }]);
  });
});
