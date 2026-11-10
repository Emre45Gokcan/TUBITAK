// Bounded reading and writing of .xlsx and UTF-8 .csv files for assessment imports.
// Nothing in a file is ever executed: formulas are reported (never evaluated), macros are refused,
// and only the first worksheet's cell values are read. No "server-only", so it is unit-tested.
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

export type Cell =
  | { kind: "empty" }
  | { kind: "string"; value: string }
  | { kind: "number"; value: number }
  | { kind: "boolean"; value: boolean }
  /** A formula cell. Its cached value is ignored: the importer asks for plain values instead. */
  | { kind: "formula" }
  | { kind: "error" };

/** Rows of cells; the first row is the header. Excel dates may arrive as serial numbers. */
export type Sheet = { rows: Cell[][]; date1904: boolean };

export const SPREADSHEET_LIMITS = {
  /** Upload size (a 2,000-row result sheet is well under 200 KB). */
  maxFileBytes: 512 * 1024,
  /** Declared uncompressed size of one .xlsx part, and of all parts read together. */
  maxPartBytes: 6 * 1024 * 1024,
  maxTotalBytes: 12 * 1024 * 1024,
  /** Header plus data rows. */
  maxRows: 2001,
  maxColumns: 30,
  maxCellChars: 500,
} as const;

/** A file the importer can't read; the message is shown to the teacher as is. */
export class SpreadsheetError extends Error {}

const EMPTY: Cell = { kind: "empty" };

// ---------------------------------------------------------------- xlsx reading

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_, entity: string) => {
    if (entity === "lt") return "<";
    if (entity === "gt") return ">";
    if (entity === "amp") return "&";
    if (entity === "quot") return '"';
    if (entity === "apos") return "'";
    const code = entity.startsWith("#x") ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

function attribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s(?:[\\w-]+:)?${name}="([^"]*)"`).exec(tag);
  return match ? decodeEntities(match[1]) : undefined;
}

/** All `<t>` texts inside a fragment (rich text runs joined; phonetic hints skipped). */
function textOf(fragment: string): string {
  const withoutPhonetic = fragment.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, "");
  let text = "";
  for (const match of withoutPhonetic.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)) text += match[1];
  return decodeEntities(text);
}

/** "AB12" → 27 (0-based column index). */
function columnIndex(reference: string): number | null {
  const letters = /^([A-Z]{1,3})\d+$/.exec(reference)?.[1];
  if (!letters) return null;
  let index = 0;
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1;
}

function clip(value: string): string {
  if (value.length > SPREADSHEET_LIMITS.maxCellChars) {
    throw new SpreadsheetError(`Bir hücre ${SPREADSHEET_LIMITS.maxCellChars} karakterden uzun; dosya beklenen biçimde değil.`);
  }
  return value;
}

function assertPlainXml(xml: string) {
  // No document type declarations: nothing may define or expand entities.
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new SpreadsheetError("Dosya desteklenmeyen XML içeriyor.");
}

function unzipParts(bytes: Uint8Array): Record<string, Uint8Array> {
  let total = 0;
  try {
    return unzipSync(bytes, {
      filter: (file) => {
        if (/(^|\/)vbaProject\.bin$/i.test(file.name)) throw new SpreadsheetError("Makro içeren dosyalar desteklenmez.");
        const wanted =
          file.name === "[Content_Types].xml" ||
          file.name === "xl/workbook.xml" ||
          file.name === "xl/_rels/workbook.xml.rels" ||
          file.name === "xl/sharedStrings.xml" ||
          /^xl\/worksheets\/[\w.-]+\.xml$/.test(file.name);
        if (!wanted) return false;
        // fflate allocates (and stops at) the declared size, so capping it bounds memory.
        if (file.originalSize > SPREADSHEET_LIMITS.maxPartBytes) throw new SpreadsheetError("Dosyadaki çalışma sayfası çok büyük.");
        total += file.originalSize;
        if (total > SPREADSHEET_LIMITS.maxTotalBytes) throw new SpreadsheetError("Dosya açıldığında çok büyük.");
        return true;
      },
    });
  } catch (error) {
    if (error instanceof SpreadsheetError) throw error;
    throw new SpreadsheetError("Dosya açılamadı; geçerli bir .xlsx dosyası değil ya da bozuk.");
  }
}

const xml = (parts: Record<string, Uint8Array>, name: string): string | null => {
  const part = parts[name];
  if (!part) return null;
  const text = strFromU8(part);
  assertPlainXml(text);
  return text;
};

/**
 * The first worksheet of an .xlsx file as cells. Refuses macro-enabled workbooks, oversized
 * parts and too many rows or columns; never evaluates anything.
 */
export function readXlsx(bytes: Uint8Array): Sheet {
  if (bytes.byteLength > SPREADSHEET_LIMITS.maxFileBytes) throw new SpreadsheetError("Dosya en fazla 512 KB olabilir.");
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04)) {
    throw new SpreadsheetError("Dosya geçerli bir .xlsx dosyası değil.");
  }
  const parts = unzipParts(bytes);
  const contentTypes = xml(parts, "[Content_Types].xml");
  const workbook = xml(parts, "xl/workbook.xml");
  if (!contentTypes || !workbook) throw new SpreadsheetError("Dosya geçerli bir .xlsx dosyası değil.");
  if (/macroEnabled/i.test(contentTypes)) throw new SpreadsheetError("Makro içeren dosyalar desteklenmez.");

  // First sheet in workbook order → its part via the workbook relationships.
  const firstSheet = /<(?:\w+:)?sheet\b[^>]*>/.exec(workbook)?.[0];
  const relationId = firstSheet ? attribute(firstSheet, "id") : undefined;
  const rels = xml(parts, "xl/_rels/workbook.xml.rels") ?? "";
  let target: string | undefined;
  for (const match of rels.matchAll(/<(?:\w+:)?Relationship\b[^>]*>/g)) {
    if (attribute(match[0], "Id") === relationId) target = attribute(match[0], "Target");
  }
  const sheetPath = target
    ? target.startsWith("/")
      ? target.slice(1)
      : `xl/${target.replace(/^\.\//, "")}`
    : "xl/worksheets/sheet1.xml";
  if (!/^xl\/worksheets\/[\w.-]+\.xml$/.test(sheetPath)) throw new SpreadsheetError("Çalışma sayfası bulunamadı.");
  const sheet = xml(parts, sheetPath);
  if (sheet === null) throw new SpreadsheetError("Çalışma sayfası bulunamadı.");
  const sharedXml = xml(parts, "xl/sharedStrings.xml");
  // fflate stops at each part's declared size and doesn't check CRCs: a damaged or tampered part
  // would be cut short. Complete parts end with their closing tag, so no rows can go missing silently.
  const complete = (text: string, root: string) => new RegExp(`</(?:\\w+:)?${root}>\\s*$`).test(text);
  if (!complete(sheet, "worksheet") || (sharedXml !== null && !complete(sharedXml, "sst"))) {
    throw new SpreadsheetError("Dosya eksik ya da bozuk; Excel'de yeniden kaydedip deneyin.");
  }

  const shared: string[] = [];
  if (sharedXml) {
    for (const match of sharedXml.matchAll(/<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>|<(?:\w+:)?si\b[^>]*\/>/g)) {
      shared.push(match[1] ? textOf(match[1]) : "");
    }
  }
  const workbookPr = /<(?:\w+:)?workbookPr\b[^>]*>/.exec(workbook)?.[0];
  const date1904 = workbookPr ? /^(1|true)$/.test(attribute(workbookPr, "date1904") ?? "") : false;

  const rows: Cell[][] = [];
  const rowPattern = /<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g;
  const cellPattern = /<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g;
  for (const rowMatch of sheet.matchAll(rowPattern)) {
    const rowNumber = Number(attribute(`<row${rowMatch[1]}>`, "r"));
    const rowIndex = Number.isInteger(rowNumber) && rowNumber > 0 ? rowNumber - 1 : rows.length;
    if (rowIndex >= SPREADSHEET_LIMITS.maxRows) {
      throw new SpreadsheetError(`Dosyada en fazla ${SPREADSHEET_LIMITS.maxRows - 1} veri satırı olabilir.`);
    }
    const cells: Cell[] = [];
    for (const cellMatch of (rowMatch[2] ?? "").matchAll(cellPattern)) {
      const tag = `<c${cellMatch[1]}>`;
      const body = cellMatch[2] ?? "";
      const reference = attribute(tag, "r");
      const column = reference ? columnIndex(reference) : cells.length;
      if (column === null) throw new SpreadsheetError("Dosyada geçersiz bir hücre adresi var.");
      if (column >= SPREADSHEET_LIMITS.maxColumns) {
        if (/<(?:\w+:)?(v|is)\b/.test(body)) throw new SpreadsheetError(`Dosyada en fazla ${SPREADSHEET_LIMITS.maxColumns} sütun olabilir.`);
        continue;
      }
      const type = attribute(tag, "t") ?? "n";
      const value = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body)?.[1];
      let cell: Cell;
      if (/<(?:\w+:)?f\b/.test(body)) cell = { kind: "formula" };
      else if (type === "inlineStr") cell = { kind: "string", value: clip(textOf(body)) };
      else if (value === undefined) cell = EMPTY;
      else if (type === "s") {
        const text = shared[Number(value)];
        if (text === undefined) throw new SpreadsheetError("Dosyada eksik paylaşılan metin var; dosya bozuk olabilir.");
        cell = { kind: "string", value: clip(text) };
      } else if (type === "str" || type === "d") cell = { kind: "string", value: clip(decodeEntities(value)) };
      else if (type === "b") cell = { kind: "boolean", value: value.trim() === "1" };
      else if (type === "e") cell = { kind: "error" };
      else {
        const number = Number(value);
        cell = Number.isFinite(number) ? { kind: "number", value: number } : { kind: "error" };
      }
      while (cells.length < column) cells.push(EMPTY);
      cells[column] = cell;
    }
    while (rows.length < rowIndex) rows.push([]);
    rows[rowIndex] = cells;
  }
  return { rows: trimEmptyRows(rows), date1904 };
}

function trimEmptyRows(rows: Cell[][]): Cell[][] {
  const isEmpty = (row: Cell[]) => row.every((c) => c.kind === "empty" || (c.kind === "string" && !c.value.trim()));
  while (rows.length && isEmpty(rows[rows.length - 1])) rows.pop();
  return rows;
}

// ---------------------------------------------------------------- csv reading

/**
 * A UTF-8 CSV (comma or semicolon separated, as Turkish Excel writes it), RFC 4180 quoting.
 * Every cell is text; nothing is interpreted as a formula.
 */
export function readCsv(bytes: Uint8Array): Sheet {
  if (bytes.byteLength > SPREADSHEET_LIMITS.maxFileBytes) throw new SpreadsheetError("Dosya en fazla 512 KB olabilir.");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new SpreadsheetError("CSV dosyası UTF-8 değil. Excel'de \"CSV UTF-8\" biçimiyle kaydedin.");
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (text.includes("\u0000")) throw new SpreadsheetError("Dosya bir metin (CSV) dosyası değil.");
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";

  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let field = "";
  let quoted = false;
  let wasQuoted = false;
  const pushField = () => {
    if (row.length >= SPREADSHEET_LIMITS.maxColumns) {
      if (field.trim()) throw new SpreadsheetError(`Dosyada en fazla ${SPREADSHEET_LIMITS.maxColumns} sütun olabilir.`);
    } else {
      row.push(field === "" && !wasQuoted ? EMPTY : { kind: "string", value: clip(field) });
    }
    field = "";
    wasQuoted = false;
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
    if (rows.length > SPREADSHEET_LIMITS.maxRows) {
      throw new SpreadsheetError(`Dosyada en fazla ${SPREADSHEET_LIMITS.maxRows - 1} veri satırı olabilir.`);
    }
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += char;
      if (field.length > SPREADSHEET_LIMITS.maxCellChars) clip(field);
    } else if (char === '"' && field === "") {
      quoted = true;
      wasQuoted = true;
    } else if (char === delimiter) pushField();
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      pushRow();
    } else field += char;
  }
  if (quoted) throw new SpreadsheetError("CSV dosyasında kapanmamış bir tırnak var.");
  if (field !== "" || row.length) pushRow();
  return { rows: trimEmptyRows(rows), date1904: false };
}

// ---------------------------------------------------------------- writing (templates)

/** Leading characters that make spreadsheet programs treat CSV text as a formula. */
const FORMULA_START = /^[=+\-@\t\r]/;

export function writeCsv(rows: (string | number)[][]): Uint8Array {
  const escape = (value: string | number) => {
    let text = String(value);
    if (typeof value === "string" && FORMULA_START.test(text)) text = `'${text}`;
    return /[;"\r\n,]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  // BOM + semicolons: Turkish Excel opens it as UTF-8 columns; the importer reads both separators.
  return strToU8(`﻿${rows.map((r) => r.map(escape).join(";")).join("\r\n")}\r\n`);
}

const escapeXml = (text: string) =>
  text.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/**
 * A minimal one-sheet .xlsx. Text is written as inline strings (never formulas), so nothing a
 * student name contains can run in Excel. `widths` are column widths in characters.
 */
export function writeXlsx(sheetName: string, rows: (string | number)[][], widths: number[] = []): Uint8Array {
  const sheetRows = rows
    .map((row, r) => {
      const cells = row
        .map((value, c) => {
          const ref = `${columnName(c)}${r + 1}`;
          if (typeof value === "number") return `<c r="${ref}"><v>${value}</v></c>`;
          if (value === "") return "";
          const style = r === 0 ? ' s="1"' : "";
          return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  const cols = widths.length
    ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`
    : "";
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    ),
    "_rels/.rels": strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    ),
    "xl/workbook.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${escapeXml(sheetName.slice(0, 31))}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    ),
    "xl/styles.xml": strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>',
    ),
    "xl/worksheets/sheet1.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${cols}<sheetData>${sheetRows}</sheetData></worksheet>`,
    ),
  };
  return zipSync(files, { level: 6 });
}
