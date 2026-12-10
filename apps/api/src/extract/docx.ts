import mammoth from "mammoth";
import { ExtractionError, type Extraction } from "./types.js";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " };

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
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_m, e: string) => ENTITIES[e] ?? "")
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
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
    throw new ExtractionError("This file could not be read as a Word document (.docx).");
  }
  const text = htmlToText(html);
  if (!text) throw new ExtractionError("This Word document has no text.");
  // .docx has no fixed pages; we report it as one "page" and cite by section text.
  return { pages: [{ page: 1, text }], warnings: [] };
}
