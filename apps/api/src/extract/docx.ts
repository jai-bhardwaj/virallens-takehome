import mammoth from "mammoth";
import { ExtractionError, noReadableText, type Extraction } from "./types.js";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " };

/** A character for a numeric entity; nothing for a number that is no character. */
const codePoint = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");

/** Converts mammoth's HTML to plain text, keeping table rows as "a | b | c" lines. */
export function htmlToText(html: string): string {
  return html
    // mammoth wraps each table cell's text in <p>; flatten cells first so a row stays on one line.
    .replace(/<(td|th)([^>]*)>([\s\S]*?)<\/\1>/gi, (_m, tag: string, attrs: string, inner: string) =>
      `<${tag}${attrs}>${inner.replace(/<\/p>\s*<p[^>]*>/gi, " ").replace(/<\/?p[^>]*>/gi, "").trim()}</${tag}>`,
    )
    .replace(/<\/(td|th)>\s*<(td|th)[^>]*>/gi, " | ")
    .replace(/<\/(p|h[1-6]|li|tr|table)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, "")
    // One pass, so "&amp;#65;" (the document's own text "&#65;") isn't decoded twice.
    .replace(/&(?:(amp|lt|gt|quot|#39|nbsp)|#(\d+)|#x([0-9a-f]+));/gi, (_m, named: string, dec: string, hex: string) =>
      named ? (ENTITIES[named.toLowerCase()] ?? "") : codePoint(dec ? Number(dec) : parseInt(hex, 16)),
    )
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .filter((l, i, all) => l.length > 0 || (i > 0 && all[i - 1].length > 0))
    .join("\n")
    .trim();
}

export async function extractDocx(data: Buffer): Promise<Extraction> {
  let html: string;
  try {
    html = (await mammoth.convertToHtml({ buffer: data })).value;
  } catch {
    throw new ExtractionError("This file could not be read as a Word document (.docx). It may be damaged: open it, save a copy and upload that.", "unreadable");
  }
  const text = htmlToText(html);
  if (!text) throw noReadableText();
  // .docx has no fixed pages; we report it as one "page" and cite by section text.
  return { pages: [{ page: 1, text }], warnings: [] };
}
