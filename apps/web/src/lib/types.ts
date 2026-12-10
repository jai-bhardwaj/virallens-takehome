export interface User {
  id: string;
  email: string;
}

export interface Features {
  answers: boolean;
  semanticSearch: boolean;
  maxUploadMb: number;
  fileTypes: string[];
}

export interface DocumentInfo {
  id: string;
  name: string;
  currentVersion: number;
  createdAt: string;
  updatedAt: string;
  pages: number;
  chunks: number;
  sizeBytes: number;
  warnings: string[];
  summary: string | null;
  history: { version: number; filename: string; uploadedAt: string }[];
}

export interface Source {
  n: number;
  kind: "cited" | "related";
  documentId: string;
  documentName: string;
  version: number;
  pageStart: number;
  pageEnd: number;
  quotes: string[];
  excerpt: string;
  currentVersion: number | null;
  outdated: boolean;
}

export type Status =
  | "answered"
  | "partial"
  | "not_found"
  | "unverified"
  | "no_model"
  | "no_documents"
  | "error"
  | "deleted"
  | null;

export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: Status;
  createdAt: string;
  sources: Source[];
}
