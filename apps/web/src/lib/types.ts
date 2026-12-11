export interface User {
  id: string;
  email: string;
}

export interface Features {
  answers: boolean;
  semanticSearch: boolean;
  maxUploadMb: number;
  /** Files go straight to private storage, not through the API (the hosted demo). */
  directUpload?: boolean;
  fileTypes: string[];
}

/** What the signed-in user has used against each limit (GET /api/usage, also returned by writes). */
export interface Usage {
  documents: { used: number; limit: number };
  storageBytes: { used: number; limit: number };
  questionsToday: { used: number; limit: number; resetsAt: string };
  maxUploadBytes: number;
  maxQuestionChars: number;
  /** AI credits: what answers and document overviews may spend this period. */
  credits: {
    /** null for an account that is never charged. */
    left: number | null;
    allowance: number;
    period: "day" | "month";
    resetsAt: string;
    unlimited: boolean;
    /** Credits held while a question is answered; asking needs at least this many. */
    perQuestion: number;
  };
}

export interface DocumentInfo {
  id: string;
  name: string;
  currentVersion: number;
  /** The folder it's filed in, or null for Unfiled. */
  folderId: string | null;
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
  | "declined"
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

export type FolderColor = "blue" | "sage" | "tan" | "clay" | "teal" | "ochre" | "rose" | "stone";

export interface Folder {
  id: string;
  name: string;
  color: FolderColor;
  createdAt: string;
  /** Set while a create is waiting for the server (optimistic row). */
  pending?: boolean;
}

/** GET /api/folders and every folder write. Counts are worked out from the document list instead. */
export interface FolderList {
  folders: (Folder & { documentCount: number })[];
  unfiledCount: number;
  limit: number;
}

/** What a question is asked about: everything, one folder, or one file. */
export type Scope = { kind: "all" } | { kind: "folder"; id: string } | { kind: "doc"; id: string };

/** A saved conversation (GET /api/chats), newest first. */
export interface Chat {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

/** One page of GET /api/chats: 50 at a time, newest first. Pass nextCursor back as `before`. */
export interface ChatPage {
  chats: Chat[];
  nextCursor: string | null;
  /** How many chats match, across all pages. */
  total: number;
}

/** POST /api/chat. conversationId names the chat the question went into (made on the first question). */
export interface AskResponse {
  messages: Message[];
  usage: Usage;
  conversationId?: string;
}
