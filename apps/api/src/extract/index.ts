import path from "node:path";
import { extractDocx } from "./docx.js";
import { extractHtml } from "./html.js";
import { DEFAULT_MAX_PAGES, extractPdf } from "./pdf.js";
import { extractPptx } from "./pptx.js";
import { ExtractionError, noReadableText, requireText, type Extraction } from "./types.js";
import { DEFAULT_MAX_ROWS, extractXlsx } from "./xlsx.js";

export { ExtractionError, NO_READABLE_TEXT } from "./types.js";
export type { Extraction, ExtractedPage, ExtractionErrorCode } from "./types.js";

export const SUPPORTED_EXTENSIONS = [".pdf", ".docx", ".xlsx", ".pptx", ".html", ".htm", ".txt", ".md", ".csv"];

const UNSUPPORTED = "Unsupported file type. Upload a PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), HTML, text, Markdown or CSV file.";

/** Older binary Office formats, which people often have: say what to save them as. */
const LEGACY: Record<string, string> = {
  ".doc": "Older Word files (.doc) aren't supported. Save it as .docx and upload it again.",
  ".xls": "Older Excel files (.xls) aren't supported. Save it as .xlsx and upload it again.",
  ".ppt": "Older PowerPoint files (.ppt) aren't supported. Save it as .pptx and upload it again.",
};

/** Pictures: no OCR, so say so and what to upload instead. */
const PICTURE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".heic", ".heif", ".tif", ".tiff", ".bmp"];
const PICTURE = "Pictures can't be read yet, because Sourced doesn't read text from images (OCR). Upload a PDF or Word file with selectable text.";
/** Other word-processor formats that save cleanly as .docx. */
const SAVE_AS_DOCX: Record<string, string> = {
  ".odt": "OpenDocument text (.odt)",
  ".rtf": "Rich Text (.rtf)",
  ".pages": "Pages",
};

/** The zip-based Office formats: the part that proves the type, and how to name it to a person. */
const OFFICE: Record<string, { part: string; kind: string; app: string; legacy: string }> = {
  ".docx": { part: "word/document.xml", kind: "a Word document", app: "Word", legacy: ".doc" },
  ".xlsx": { part: "xl/workbook.xml", kind: "an Excel workbook", app: "Excel", legacy: ".xls" },
  ".pptx": { part: "ppt/presentation.xml", kind: "a PowerPoint deck", app: "PowerPoint", legacy: ".ppt" },
};

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const ZIP = [0x50, 0x4b, 0x03, 0x04]; // PK\x03\x04
/** OLE compound file: old .doc/.xls/.ppt, and password-protected .docx/.xlsx/.pptx. */
const COMPOUND = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ENCRYPTED_PACKAGE = Buffer.from("EncryptedPackage", "utf16le");

/** Signatures of other binary formats, so a binary file renamed to .txt is caught by its bytes. */
const BINARY_SIGNATURES: [string, number[]][] = [
  ["a PNG image", [0x89, 0x50, 0x4e, 0x47]],
  ["a JPEG image", [0xff, 0xd8, 0xff]],
  ["a GIF image", [0x47, 0x49, 0x46, 0x38]],
  ["a program", [0x7f, 0x45, 0x4c, 0x46]], // ELF
  ["a program", [0x4d, 0x5a]], // MZ (Windows)
];

const startsWithBytes = (data: Buffer, sig: number[]) => sig.every((b, i) => data[i] === b);
/** A UTF-16 byte-order mark, as Notepad's "Unicode" encoding writes: its text holds NUL bytes by design. */
const utf16Order = (data: Buffer): "utf-16le" | "utf-16be" | undefined =>
  startsWithBytes(data, [0xff, 0xfe]) ? "utf-16le" : startsWithBytes(data, [0xfe, 0xff]) ? "utf-16be" : undefined;
const isPdf = (data: Buffer) => data.subarray(0, 1024).indexOf("%PDF-", 0, "latin1") !== -1;
const isEncryptedOffice = (data: Buffer) => startsWithBytes(data, COMPOUND) && data.indexOf(ENCRYPTED_PACKAGE) !== -1;

/** What a file's bytes look like, in words for a message ("an Excel workbook, .xlsx"), when we can tell. */
function describeContent(data: Buffer): string | undefined {
  // Only at the very start: a text file may well mention "%PDF-" further in.
  if (startsWithBytes(data, PDF)) return "a PDF";
  if (startsWithBytes(data, ZIP)) {
    // Zip entry names are stored uncompressed, so the part that marks each type is in plain bytes.
    for (const [ext, o] of Object.entries(OFFICE)) if (data.indexOf(o.part, 0, "latin1") !== -1) return `${o.kind}, ${ext}`;
    return "a zip file";
  }
  if (startsWithBytes(data, COMPOUND)) return isEncryptedOffice(data) ? "a password-protected Office file" : "an older Office file (like .doc or .xls)";
  if (utf16Order(data)) return "plain text";
  const binary = BINARY_SIGNATURES.find(([, sig]) => startsWithBytes(data, sig));
  if (binary) return binary[0];
  if (data.indexOf(0) === -1 && !new TextDecoder().decode(data.subarray(0, 4096), { stream: true }).includes("\uFFFD")) return "plain text";
  return undefined;
}

/**
 * Checks that a file's bytes match its extension before any parser sees it:
 * a PDF must carry the %PDF- marker near the start, a .docx/.xlsx/.pptx must be a zip that
 * holds its type's main part, and text and HTML files must be text (no NUL bytes, not a known
 * binary format). The name alone is never trusted. Each refusal says what the file looks like.
 */
/** The checks a file's name alone allows, made before its bytes arrive. Returns the extension. */
export function checkFileName(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  if (LEGACY[ext]) throw new ExtractionError(LEGACY[ext], "file_type");
  if (PICTURE_EXTENSIONS.includes(ext)) throw new ExtractionError(PICTURE, "file_type");
  if (SAVE_AS_DOCX[ext]) throw new ExtractionError(`${SAVE_AS_DOCX[ext]} files aren't supported. Save it as .docx and upload it again.`, "file_type");
  if (!SUPPORTED_EXTENSIONS.includes(ext)) throw new ExtractionError(UNSUPPORTED, "file_type");
  return ext;
}

export function checkFileType(filename: string, data: Buffer): void {
  const ext = checkFileName(filename);
  if (data.length === 0) throw new ExtractionError("This file is empty.", "no_text");
  const office = OFFICE[ext];
  if (ext === ".pdf") {
    // The spec allows a little junk before the header, so look in the first 1 KB.
    if (!isPdf(data)) {
      const looks = describeContent(data);
      throw new ExtractionError(`This file is named .pdf but isn't a PDF${looks ? ` (it looks like ${looks})` : ""}.`, "file_type");
    }
  } else if (office) {
    if (startsWithBytes(data, COMPOUND)) {
      if (isEncryptedOffice(data)) {
        throw new ExtractionError(`This ${office.kind.split(" ").slice(1).join(" ")} is password-protected. Remove the password in ${office.app} and upload it again.`, "encrypted");
      }
      throw new ExtractionError(`This file is named ${ext} but is in an older Office format (like ${office.legacy}). Save it as ${ext} and upload it again.`, "file_type");
    }
    if (!startsWithBytes(data, ZIP) || data.indexOf(office.part, 0, "latin1") === -1) {
      const looks = describeContent(data);
      throw new ExtractionError(`This file is named ${ext} but isn't ${office.kind}${looks ? ` (it looks like ${looks})` : ""}.`, "file_type");
    }
  } else {
    const looks = describeContent(data);
    if (looks && looks !== "plain text") throw new ExtractionError(`This file is named ${ext} but looks like ${looks}.`, "file_type");
    if (!utf16Order(data) && data.indexOf(0) !== -1) throw new ExtractionError(`This file is named ${ext} but isn't plain text.`, "file_type");
  }
}

/**
 * Decodes a text file: a UTF-16 byte-order mark means UTF-16 (Notepad's "Unicode"); valid UTF-8
 * (with or without a BOM) is UTF-8; anything else is read as Windows-1252, which is what Excel and
 * older Windows tools write, so "José" stays "José" instead of becoming replacement characters.
 */
function decodeText(data: Buffer): string {
  const order = utf16Order(data);
  let text: string;
  if (order) text = new TextDecoder(order).decode(data);
  else {
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    } catch {
      // Windows-1252 text is mostly plain ASCII with a few accented letters; bytes that are mostly
      // high (like a damaged or binary file) are not text in any encoding we should guess at.
      let ascii = 0;
      for (const b of data) if (b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127)) ascii++;
      if (ascii / data.length < 0.85) {
        throw new ExtractionError("This file doesn't look like UTF-8 text. Save it as UTF-8 and upload it again.", "file_type");
      }
      text = new TextDecoder("windows-1252").decode(data);
    }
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
export async function extractText(
  filename: string,
  data: Buffer,
  opts: { maxPdfPages?: number; maxSpreadsheetRows?: number } = {},
): Promise<Extraction> {
  checkFileType(filename, data);
  const ext = path.extname(filename).toLowerCase();
  const maxPages = opts.maxPdfPages ?? DEFAULT_MAX_PAGES;
  switch (ext) {
    case ".pdf":
      return requireText(await extractPdf(data, maxPages));
    case ".docx":
      return requireText(await extractDocx(data));
    case ".xlsx":
      return extractXlsx(data, opts.maxSpreadsheetRows ?? DEFAULT_MAX_ROWS);
    case ".pptx":
      // A slide is a page: the same cap keeps one upload's indexing cost bounded.
      return extractPptx(data, maxPages);
    case ".html":
    case ".htm":
      return extractHtml(data, decodeText);
    case ".txt":
    case ".md": {
      const text = decodeText(data).trim();
      if (!text) throw noReadableText();
      return { pages: [{ page: 1, text }], warnings: [] };
    }
    case ".csv": {
      // A row of empty cells (",,,") is no text, the same as an empty spreadsheet row.
      const rows = decodeText(data)
        .split("\n")
        .map(parseCsvLine)
        .filter((cells) => cells.some(Boolean));
      if (rows.length === 0) throw noReadableText();
      return { pages: [{ page: 1, text: rows.map((cells) => cells.join(" | ")).join("\n") }], warnings: [] };
    }
    default:
      throw new ExtractionError(UNSUPPORTED, "file_type");
  }
}
