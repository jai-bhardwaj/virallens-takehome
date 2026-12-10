import path from "node:path";
import { extractDocx } from "./docx.js";
import { DEFAULT_MAX_PAGES, extractPdf } from "./pdf.js";
import { ExtractionError, type Extraction } from "./types.js";

export { ExtractionError } from "./types.js";
export type { Extraction, ExtractedPage } from "./types.js";

export const SUPPORTED_EXTENSIONS = [".pdf", ".docx", ".txt", ".md", ".csv"];

/** Signatures of common binary formats, so a binary file renamed to .txt is caught by its bytes. */
const BINARY_SIGNATURES: [string, number[]][] = [
  ["a PDF", [0x25, 0x50, 0x44, 0x46, 0x2d]], // %PDF-
  ["a zip or Office file", [0x50, 0x4b, 0x03, 0x04]], // PK\x03\x04
  ["a PNG image", [0x89, 0x50, 0x4e, 0x47]],
  ["a JPEG image", [0xff, 0xd8, 0xff]],
  ["a GIF image", [0x47, 0x49, 0x46, 0x38]],
  ["a program", [0x7f, 0x45, 0x4c, 0x46]], // ELF
  ["a program", [0x4d, 0x5a]], // MZ (Windows)
];

const startsWithBytes = (data: Buffer, sig: number[]) => sig.every((b, i) => data[i] === b);

/**
 * Checks that a file's bytes match its extension before any parser sees it:
 * a PDF must carry the %PDF- marker near the start, a .docx must be a zip that
 * holds word/document.xml, and text files must be text (no NUL bytes, not a
 * known binary format). The name alone is never trusted.
 */
export function checkFileType(filename: string, data: Buffer): void {
  const ext = path.extname(filename).toLowerCase();
  if (!SUPPORTED_EXTENSIONS.includes(ext)) {
    throw new ExtractionError(`Unsupported file type. Upload ${SUPPORTED_EXTENSIONS.join(", ")}.`, "file_type");
  }
  if (data.length === 0) throw new ExtractionError("This file is empty.");
  switch (ext) {
    case ".pdf":
      // The spec allows a little junk before the header, so look in the first 1 KB.
      if (data.subarray(0, 1024).indexOf("%PDF-", 0, "latin1") === -1) {
        throw new ExtractionError("This file is named .pdf but isn't a PDF.", "file_type");
      }
      return;
    case ".docx":
      // Zip entry names are stored uncompressed, so a real .docx contains this path in plain bytes.
      if (!startsWithBytes(data, [0x50, 0x4b, 0x03, 0x04]) || data.indexOf("word/document.xml", 0, "latin1") === -1) {
        throw new ExtractionError("This file is named .docx but isn't a Word document.", "file_type");
      }
      return;
    default: {
      const binary = BINARY_SIGNATURES.find(([, sig]) => startsWithBytes(data, sig));
      if (binary) throw new ExtractionError(`This file is named ${ext} but looks like ${binary[0]}.`, "file_type");
      if (data.indexOf(0) !== -1) throw new ExtractionError(`This file is named ${ext} but isn't plain text.`, "file_type");
    }
  }
}

function decodeText(data: Buffer): string {
  const text = new TextDecoder("utf-8", { fatal: false }).decode(data);
  // Lots of replacement characters means this isn't really text.
  const bad = (text.match(/�/g) ?? []).length;
  if (bad > 20 && bad / Math.max(text.length, 1) > 0.01) {
    throw new ExtractionError("This file doesn't look like UTF-8 text. Save it as UTF-8 and upload it again.", "file_type");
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
export async function extractText(filename: string, data: Buffer, opts: { maxPdfPages?: number } = {}): Promise<Extraction> {
  checkFileType(filename, data);
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case ".pdf":
      return extractPdf(data, opts.maxPdfPages ?? DEFAULT_MAX_PAGES);
    case ".docx":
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
