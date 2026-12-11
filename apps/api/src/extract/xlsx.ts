import { attr, decodeXml, elements, openPackage, relationships, textOf } from "./ooxml.js";
import { requireText, type Extraction, type ExtractedPage } from "./types.js";

/** Rows read across the whole workbook. Past this, a sheet is a database export, not a document. */
export const DEFAULT_MAX_ROWS = 20_000;
/** Columns read per row; cells further right are dropped. */
export const MAX_COLUMNS = 100;
/** Sheets read per workbook. */
export const MAX_SHEETS = 200;

/** "B" -> 1, "AA" -> 26: the zero-based column of a cell reference like "AA12". */
function columnIndex(ref: string | undefined): number | undefined {
  const letters = ref?.match(/^[A-Z]+/i)?.[0];
  if (!letters) return undefined;
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** A shared or inline string's text: its runs joined, without phonetic hints (<rPh>). */
const stringItem = (xml: string) => textOf(xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, ""), "t");

type DateKind = "date" | "time" | "datetime";

/** Built-in number formats that show a date or time (ECMA-376 18.8.30). */
const BUILTIN_DATES: Record<number, DateKind> = {
  14: "date", 15: "date", 16: "date", 17: "date", 18: "time", 19: "time", 20: "time", 21: "time", 22: "datetime", 45: "time", 46: "time", 47: "time",
};

/** Whether a custom format code shows a date or time: "yyyy-mm-dd" does, "#,##0.00" and "0 \"days\"" don't. */
function dateKind(code: string): DateKind | undefined {
  const bare = code
    .split(";")[0]
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/\[(?:\$|Red|Black|Blue|Green|Cyan|Magenta|White|Yellow|Color|>|<|=)[^\]]*\]/gi, "");
  // [h]:mm is a duration, not a time of day: leave it as the stored number.
  if (/\[[hms]+\]/i.test(bare) || /^general$/i.test(bare.trim())) return undefined;
  const date = /[dy]/i.test(bare) || (/m/i.test(bare) && !/[hs]/i.test(bare));
  const time = /[hs]/i.test(bare) || /AM\/PM/i.test(bare);
  return date && time ? "datetime" : date ? "date" : time ? "time" : undefined;
}

/**
 * For each cell style index (a cell's s="n"), whether it shows a date or time. Excel stores a
 * date as a day count ("46096"); shown as stored, a model could quote that number as if it
 * were the answer. Every other number stays exactly as stored.
 */
function dateStyles(styles: string): (DateKind | undefined)[] {
  const custom = new Map<number, DateKind | undefined>();
  for (const f of elements(/<numFmts\b[\s\S]*?<\/numFmts>/.exec(styles)?.[0] ?? "", "numFmt")) {
    custom.set(Number(attr(f.attrs, "numFmtId")), dateKind(attr(f.attrs, "formatCode") ?? ""));
  }
  const xfs = /<cellXfs\b[\s\S]*?<\/cellXfs>/.exec(styles)?.[0] ?? "";
  return [...elements(xfs, "xf")].map((xf) => {
    const id = Number(attr(xf.attrs, "numFmtId") ?? 0);
    return custom.has(id) ? custom.get(id) : BUILTIN_DATES[id];
  });
}

const pad = (n: number) => String(n).padStart(2, "0");

/** A stored day count as "2026-03-15", "14:30" or "2026-03-15 14:30", in the workbook's date system. */
export function serialToDate(serial: number, kind: DateKind, date1904: boolean): string | undefined {
  if (!Number.isFinite(serial) || serial < 0 || serial > 2958465) return undefined;
  // The 1900 system counts a 29 Feb 1900 that never was, so days before it are one off.
  const days = date1904 ? serial + 1462 : serial < 60 ? serial + 1 : serial;
  const ms = Math.round(days * 86400) * 1000 + Date.UTC(1899, 11, 30);
  const d = new Date(ms);
  const day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${d.getUTCSeconds() ? `:${pad(d.getUTCSeconds())}` : ""}`;
  return kind === "date" ? day : kind === "time" ? time : `${day} ${time}`;
}

interface Workbook {
  shared: string[];
  dates: (DateKind | undefined)[];
  date1904: boolean;
}

/** What a cell shows: shared and inline strings, numbers as stored (dates as dates), TRUE/FALSE, errors like #N/A. */
function cellText(attrs: string, inner: string, book: Workbook): string {
  const type = attr(attrs, "t") ?? "n";
  if (type === "inlineStr") return stringItem(inner);
  const v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner)?.[1];
  if (v === undefined) return "";
  const value = decodeXml(v);
  if (type === "s") return book.shared[Number(value)] ?? "";
  if (type === "b") return value === "1" ? "TRUE" : value === "0" ? "FALSE" : value;
  if (type === "n") {
    const kind = book.dates[Number(attr(attrs, "s") ?? 0)];
    if (kind) return serialToDate(Number(value), kind, book.date1904) ?? value;
  }
  return value;
}

/** One line per cell's text: spaces and line breaks inside a cell collapse, so a row stays one line. */
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Each worksheet becomes one page, numbered by its tab position, starting with a "Sheet: <name>"
 * line, then one "a | b | c" line per row so cells can be quoted word for word and the chunker
 * repeats the header row. Numbers are kept as stored, except that date-formatted cells read
 * as dates. Empty rows and trailing empty cells are skipped; a gap between cells
 * stays an empty column so values keep their header.
 */
export async function extractXlsx(data: Buffer, maxRows = DEFAULT_MAX_ROWS): Promise<Extraction> {
  const pkg = await openPackage(data, "an Excel workbook (.xlsx)");
  const workbook = (await pkg.read("xl/workbook.xml")) ?? "";
  const rels = await relationships(pkg, "xl/workbook.xml");

  const sharedPart = [...rels.values()].find((r) => r.type.endsWith("/sharedStrings"))?.target ?? "xl/sharedStrings.xml";
  const sharedXml = (await pkg.read(sharedPart)) ?? "";
  const stylesPart = [...rels.values()].find((r) => r.type.endsWith("/styles"))?.target ?? "xl/styles.xml";
  const book: Workbook = {
    shared: [...elements(sharedXml, "si")].map((si) => clean(stringItem(si.inner))),
    dates: dateStyles((await pkg.read(stylesPart)) ?? ""),
    date1904: /<workbookPr\b[^>]*\bdate1904\s*=\s*["'](?:1|true)["']/.test(workbook),
  };

  const warnings: string[] = [];
  const pages: ExtractedPage[] = [];
  let rowsRead = 0;
  let rowsCut = false;
  let columnsCut = false;
  const sheets = [...elements(workbook, "sheet")];
  if (sheets.length > MAX_SHEETS) warnings.push(`This workbook has ${sheets.length} sheets; only the first ${MAX_SHEETS} are searchable.`);

  for (const [i, sheet] of sheets.slice(0, MAX_SHEETS).entries()) {
    const name = clean(attr(sheet.attrs, "name") ?? `Sheet ${i + 1}`);
    const rel = rels.get(attr(sheet.attrs, "r:id") ?? "");
    // Chart sheets and dialog sheets have no cells.
    if (!rel || !rel.type.endsWith("/worksheet")) continue;
    const xml = await pkg.read(rel.target);
    if (!xml) continue;

    const lines: string[] = [];
    for (const row of elements(xml, "row")) {
      if (rowsRead >= maxRows) {
        rowsCut = true;
        break;
      }
      const cells: string[] = [];
      let next = 0;
      for (const c of elements(row.inner, "c")) {
        const col = columnIndex(attr(c.attrs, "r")) ?? next;
        next = col + 1;
        if (col >= MAX_COLUMNS) {
          columnsCut = true;
          continue;
        }
        const text = clean(cellText(c.attrs, c.inner, book));
        if (text) cells[col] = text;
      }
      if (cells.length === 0) continue;
      lines.push(Array.from(cells, (c) => c ?? "").join(" | "));
      rowsRead++;
    }
    if (lines.length > 0) pages.push({ page: i + 1, text: [`Sheet: ${name}`, ...lines].join("\n") });
    if (rowsCut) break;
  }

  if (rowsCut) warnings.push(`This workbook is very large; only the first ${maxRows.toLocaleString("en-US")} rows are searchable.`);
  if (columnsCut) warnings.push(`Some rows are wider than ${MAX_COLUMNS} columns; cells past column ${MAX_COLUMNS} aren't searchable.`);
  return requireText({ pages, warnings });
}
