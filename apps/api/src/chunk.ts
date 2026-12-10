import type { ExtractedPage } from "./extract/index.js";

export interface Chunk {
  ordinal: number;
  pageStart: number;
  pageEnd: number;
  text: string;
}

interface Line {
  page: number;
  text: string;
  isRow: boolean;
}

export const TARGET_CHARS = 1200;
const OVERLAP_CHARS = 200;
const isTableRow = (text: string) => text.includes(" | ");

/** Splits a single over-long line on sentence boundaries, then hard-wraps as a last resort. */
function splitLongLine(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const parts: string[] = [];
  let cur = "";
  for (const sentence of text.split(/(?<=[.!?;:])\s+/)) {
    if (cur && cur.length + sentence.length + 1 > max) {
      parts.push(cur);
      cur = "";
    }
    if (sentence.length > max) {
      for (let i = 0; i < sentence.length; i += max) parts.push(sentence.slice(i, i + max));
    } else {
      cur = cur ? `${cur} ${sentence}` : sentence;
    }
  }
  if (cur) parts.push(cur);
  return parts;
}

/**
 * Line-aware chunking across pages.
 * - Chunks never split a line, so a table row always stays whole.
 * - When a chunk starts in the middle of a table, the table's header row is
 *   repeated at the top, so "INR 1,200" still sits next to "Monthly fee".
 * - A chunk never spans two pages, so a citation names the exact page.
 */
export function chunkPages(pages: ExtractedPage[], target = TARGET_CHARS): Chunk[] {
  const lines: Line[] = [];
  for (const p of pages) {
    for (const raw of p.text.split("\n")) {
      const text = raw.trim();
      if (!text) continue;
      for (const piece of splitLongLine(text, target)) lines.push({ page: p.page, text: piece, isRow: isTableRow(piece) });
    }
  }

  // Header row of the table each line belongs to (the first row of a run of rows).
  const headers: (string | undefined)[] = [];
  let header: string | undefined;
  lines.forEach((line, i) => {
    if (!line.isRow) header = undefined;
    else if (i === 0 || !lines[i - 1].isRow) header = line.text;
    headers.push(header);
  });

  const chunks: Chunk[] = [];
  let start = 0;
  while (start < lines.length) {
    let end = start;
    let size = 0;
    const prefix = lines[start].isRow && headers[start] && headers[start] !== lines[start].text ? `${headers[start]}\n` : "";
    size += prefix.length;
    // Never cross a page boundary, so every citation points at exactly one page.
    while (
      end < lines.length &&
      (end === start || (lines[end].page === lines[start].page && size + lines[end].text.length + 1 <= target))
    ) {
      size += lines[end].text.length + 1;
      end++;
    }
    const slice = lines.slice(start, end);
    chunks.push({
      ordinal: chunks.length,
      pageStart: slice[0].page,
      pageEnd: slice[slice.length - 1].page,
      text: prefix + slice.map((l) => l.text).join("\n"),
    });
    if (end >= lines.length) break;
    // Step back a few lines for overlap, but always move forward.
    let next = end;
    let overlap = 0;
    while (
      next - 1 > start &&
      lines[next - 1].page === lines[end].page &&
      overlap + lines[next - 1].text.length <= OVERLAP_CHARS
    ) {
      next--;
      overlap += lines[next].text.length + 1;
    }
    start = next;
  }
  return chunks;
}
