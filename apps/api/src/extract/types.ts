export interface ExtractedPage {
  page: number;
  text: string;
}

export interface Extraction {
  pages: ExtractedPage[];
  warnings: string[];
}

export class ExtractionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExtractionError";
  }
}
