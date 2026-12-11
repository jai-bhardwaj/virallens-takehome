export interface ExtractedPage {
  /** The page, slide or sheet number, counted from 1 as the reader sees it in the file. */
  page: number;
  text: string;
}

export interface Extraction {
  pages: ExtractedPage[];
  warnings: string[];
}

/**
 * - "file_type": the bytes don't match the name, or the type isn't supported
 * - "too_many_pages": over the page or slide cap
 * - "encrypted": the file needs a password to open
 * - "no_text": the file opened but holds no text we can read (an empty file, or a scanned image)
 * - "unreadable": the file is damaged or couldn't be parsed
 */
export type ExtractionErrorCode = "file_type" | "too_many_pages" | "encrypted" | "no_text" | "unreadable";

export class ExtractionError extends Error {
  constructor(
    message: string,
    public code: ExtractionErrorCode = "unreadable",
  ) {
    super(message);
    this.name = "ExtractionError";
  }
}

/** One message for every file that opens but has no text, whatever its type. */
export const NO_READABLE_TEXT =
  "No readable text was found in this file. It may be empty, or a scanned image or photo of a page, and OCR (reading text from images) isn't supported. Upload a version with selectable text.";

export const noReadableText = () => new ExtractionError(NO_READABLE_TEXT, "no_text");

/** Throws the no-text error when every page is blank. */
export function requireText(extraction: Extraction): Extraction {
  if (!extraction.pages.some((p) => p.text.trim().length > 0)) throw noReadableText();
  return extraction;
}
