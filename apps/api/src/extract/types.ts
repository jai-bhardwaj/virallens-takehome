export interface ExtractedPage {
  page: number;
  text: string;
}

export interface Extraction {
  pages: ExtractedPage[];
  warnings: string[];
}

export class ExtractionError extends Error {
  constructor(
    message: string,
    /** "file_type" when the bytes don't match the name, "too_many_pages", or "unreadable". */
    public code: "file_type" | "too_many_pages" | "unreadable" = "unreadable",
  ) {
    super(message);
    this.name = "ExtractionError";
  }
}
