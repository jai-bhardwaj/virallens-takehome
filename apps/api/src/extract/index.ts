import path from "node:path";
import { extractDocx } from "./docx.js";
import { extractPdf } from "./pdf.js";
import { ExtractionError, type Extraction } from "./types.js";

export { ExtractionError } from "./types.js";
export type { Extraction, ExtractedPage } from "./types.js";

export const SUPPORTED_EXTENSIONS = [".pdf", ".docx", ".txt", ".md", ".csv"];

function decodeText(data: Buffer): string {
  const text = new TextDecoder("utf-8", { fatal: false }).decode(data);
  // Lots of replacement characters means this isn't really text.
  const bad = (text.match(/�/g) ?? []).length;
  if (bad > 20 && bad / Math.max(text.length, 1) > 0.01) {
    throw new ExtractionError("This file doesn't look like UTF-8 text.");
  }
  return text.replace(/\r\n?/g, "\n");
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { out.push(cur.trim()); cur = ""; }
    else cur += c;
  }
  out.push(cur.trim());
  return out;
}

/** Extracts text by file type. The type is checked against the file's bytes, not just its name. */
export async function extractText(filename: string, data: Buffer): Promise<Extraction> {
  const ext = path.extname(filename).toLowerCase();
  const head = data.subarray(0, 5).toString("latin1");
  switch (ext) {
    case ".pdf":
      if (!head.startsWith("%PDF")) throw new ExtractionError("This file is named .pdf but isn't a PDF.");
      return extractPdf(data);
    case ".docx":
      if (!head.startsWith("PK")) throw new ExtractionError("This file is named .docx but isn't a Word document.");
      return extractDocx(data);
    case ".txt":
    case ".md": {
      const text = decodeText(data).trim();
      if (!text) throw new ExtractionError("This file is empty.");
      return { pages: [{ page: 1, text }], warnings: [] };
    }
    case ".csv": {
      const lines = decodeText(data).split("\n").filter((l) => l.trim());
      if (lines.length === 0) throw new ExtractionError("This file is empty.");
      const text = lines.map((l) => parseCsvLine(l).join(" | ")).join("\n");
      return { pages: [{ page: 1, text }], warnings: [] };
    }
    default:
      throw new ExtractionError(`Unsupported file type. Upload ${SUPPORTED_EXTENSIONS.join(", ")}.`);
  }
}
