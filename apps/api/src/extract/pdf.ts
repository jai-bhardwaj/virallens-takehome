import { ExtractionError, noReadableText, type Extraction, type ExtractedPage } from "./types.js";

// pdfjs is loaded lazily: it is large and only needed for PDFs.
type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
let pdfjsPromise: Promise<PdfJs> | undefined;
const loadPdfJs = () => (pdfjsPromise ??= import("pdfjs-dist/legacy/build/pdf.mjs"));

interface Item {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export const DEFAULT_MAX_PAGES = 1000;

/** C0 control characters other than tab, newline and carriage return. */
const UNMAPPED = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;
/** A stray one or two can be noise; this many means the font's letters aren't mapped. */
const UNMAPPED_WARN_AT = 3;

/**
 * Rebuilds each page's reading order from text positions instead of trusting the
 * PDF's internal order. Items on the same baseline become one line; a wide
 * horizontal gap between items becomes " | " so table rows keep their columns
 * (e.g. "Premium plan | ₹1,200 | per month") instead of collapsing into a run
 * of numbers that retrieval and the model can't line up.
 */
export function itemsToLines(items: Item[]): string[] {
  const usable = items.filter((i) => i.str.trim().length > 0);
  if (usable.length === 0) return [];
  usable.sort((a, b) => b.y - a.y || a.x - b.x);

  const rows: Item[][] = [];
  for (const item of usable) {
    const row = rows[rows.length - 1];
    const tolerance = Math.max(2, Math.min(item.height || 10, 12) * 0.5);
    if (row && Math.abs(row[0].y - item.y) <= tolerance) row.push(item);
    else rows.push([item]);
  }

  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    let line = "";
    let prevEnd: number | undefined;
    for (const item of row) {
      const text = item.str.replace(/\s+/g, " ");
      if (prevEnd === undefined) {
        line = text;
      } else {
        const gap = item.x - prevEnd;
        const charWidth = item.str.length > 0 && item.width > 0 ? item.width / item.str.length : (item.height || 10) * 0.5;
        if (gap > Math.max(charWidth * 3, 12)) line += " | " + text.trim();
        else if (gap > charWidth * 0.2 && !line.endsWith(" ") && !text.startsWith(" ")) line += " " + text;
        else line += text;
      }
      prevEnd = item.x + item.width;
    }
    return line.trim();
  });
}

const damaged = () =>
  new ExtractionError("This file could not be read as a PDF. It may be damaged: open it, save or print it to a new PDF and upload that.", "unreadable");

export async function extractPdf(data: Buffer, maxPages = DEFAULT_MAX_PAGES): Promise<Extraction> {
  const pdfjs = await loadPdfJs();
  const task = pdfjs.getDocument({ data: new Uint8Array(data), useSystemFonts: false, verbosity: 0 });
  let doc;
  try {
    doc = await task.promise;
  } catch (err) {
    await task.destroy().catch(() => {});
    if (err instanceof Error && err.name === "PasswordException") {
      throw new ExtractionError("This PDF is password-protected. Remove the password and upload it again.", "encrypted");
    }
    throw damaged();
  }

  const warnings: string[] = [];
  if (doc.numPages > maxPages) {
    await task.destroy().catch(() => {});
    throw new ExtractionError(`This PDF has ${doc.numPages} pages; the limit is ${maxPages}. Split it into smaller files.`, "too_many_pages");
  }

  const pages: ExtractedPage[] = [];
  // Control characters in a page's text are glyphs the PDF maps to no real letter. Some apps write
  // Hindi and other Indian-script PDFs this way; the letters around them often read wrongly too.
  let unmapped = 0;
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const items: Item[] = [];
      for (const raw of content.items) {
        if (!("str" in raw)) continue;
        const str = raw.str.replace(UNMAPPED, () => {
          unmapped++;
          return "";
        });
        items.push({
          str,
          x: raw.transform[4],
          y: raw.transform[5],
          width: raw.width,
          height: raw.height || Math.abs(raw.transform[3]),
        });
      }
      pages.push({ page: n, text: itemsToLines(items).join("\n") });
      page.cleanup();
    }
  } catch {
    // A page whose content stream is broken: the file opened but can't be read through.
    throw damaged();
  } finally {
    await task.destroy();
  }

  const chars = pages.reduce((sum, p) => sum + p.text.length, 0);
  const emptyPages = pages.filter((p) => p.text.trim().length < 20).length;
  if (chars === 0) throw noReadableText();
  if (unmapped >= UNMAPPED_WARN_AT) {
    warnings.push(
      "Some letters in this PDF can't be read correctly, which happens with Hindi and other Indian-script PDFs from some apps. Answers from those parts may be wrong; if you have the Word file it came from, upload that instead.",
    );
  }
  if (emptyPages > 0) {
    warnings.push(
      `${emptyPages} of ${pages.length} page(s) have little or no text (likely scanned images). Answers can't use those pages.`,
    );
  }
  return { pages, warnings };
}
