import { attr, decodeXml, elements, openPackage, relationships } from "./ooxml.js";
import { ExtractionError, requireText, type Extraction, type ExtractedPage } from "./types.js";

/** Placeholders that hold page furniture, not content: slide number, date, the notes page's slide picture. */
const FURNITURE = new Set(["sldNum", "dt", "sldImg"]);

/** A paragraph's text, with <a:br/> line breaks kept as new lines. */
function paragraphLines(p: string): string[] {
  const marked = p.replace(/<br\b[^>]*\/?>/g, "<t>\n</t>");
  let text = "";
  for (const t of elements(marked, "t")) text += decodeXml(t.inner);
  return text.split("\n").map((l) => l.replace(/\s+/g, " ").trim());
}

/**
 * The lines of a slide or notes page, in the order the shapes are drawn: each paragraph a
 * line, each table row one "a | b" line. Placeholders for slide numbers and dates are skipped.
 */
function drawingLines(xml: string): string[] {
  const tree = /<spTree\b[\s\S]*<\/spTree>/.exec(xml)?.[0] ?? xml;
  const kept = tree.replace(/<sp\b[\s\S]*?<\/sp>/g, (sp) => {
    const ph = /<ph\b([^>]*)>/.exec(sp);
    return ph && FURNITURE.has(attr(ph[1], "type") ?? "") ? "" : sp;
  });
  const lines: string[] = [];
  for (const m of kept.matchAll(/<tbl\b[\s\S]*?<\/tbl>|<p(?=[\s>])[\s\S]*?<\/p>/g)) {
    const block = m[0];
    if (block.startsWith("<tbl")) {
      for (const tr of elements(block, "tr")) {
        const cells = [...elements(tr.inner, "tc")].map((tc) => [...elements(tc.inner, "p")].flatMap((p) => paragraphLines(p.inner)).filter(Boolean).join(" "));
        if (cells.some(Boolean)) lines.push(cells.join(" | "));
      }
    } else {
      lines.push(...paragraphLines(block));
    }
  }
  return lines.filter(Boolean);
}

/**
 * Each slide becomes one page numbered by its place in the deck (presentation.xml's order,
 * not the slide file names), starting with a "Slide N" line. Speaker notes follow the slide's
 * own text, the first line marked "Speaker notes:". Slides with no text have no page.
 */
export async function extractPptx(data: Buffer, maxSlides: number): Promise<Extraction> {
  const pkg = await openPackage(data, "a PowerPoint deck (.pptx)");
  const presentation = (await pkg.read("ppt/presentation.xml")) ?? "";
  const rels = await relationships(pkg, "ppt/presentation.xml");
  const slideParts = [...elements(presentation, "sldId")]
    .map((s) => rels.get(attr(s.attrs, "r:id") ?? ""))
    .filter((r) => r !== undefined && r.type.endsWith("/slide"))
    .map((r) => r!.target);
  if (slideParts.length > maxSlides) {
    throw new ExtractionError(`This deck has ${slideParts.length} slides; the limit is ${maxSlides}. Split it into smaller files.`, "too_many_pages");
  }

  const pages: ExtractedPage[] = [];
  for (const [i, part] of slideParts.entries()) {
    const xml = await pkg.read(part);
    if (!xml) continue;
    const lines = drawingLines(xml);
    const notesRel = [...(await relationships(pkg, part)).values()].find((r) => r.type.endsWith("/notesSlide"));
    const notesXml = notesRel ? await pkg.read(notesRel.target) : undefined;
    const notes = notesXml ? drawingLines(notesXml) : [];
    if (notes.length > 0) lines.push(`Speaker notes: ${notes[0]}`, ...notes.slice(1));
    if (lines.length > 0) pages.push({ page: i + 1, text: [`Slide ${i + 1}`, ...lines].join("\n") });
  }
  return requireText({ pages, warnings: [] });
}
