import type { CSSProperties } from "react";
import type { DocumentInfo, Folder, Scope } from "./types";
import { ALL_DOT, dotStyle, FILE_DOT, FOLDER_HEX } from "./sx";

/** What the header chip, the composer chip and an answer's "Answered from" line say about a scope. */
export interface ScopeInfo {
  /** "All documents", "Legal", "northwind-msa.pdf". */
  name: string;
  /** "all documents", "the Legal folder", "northwind-msa.pdf". */
  phrase: string;
  /** "3 docs", "1 file". */
  count: string;
  /** How many documents a question would read. */
  n: number;
  dot: CSSProperties;
}

export const sameScope = (a: Scope, b: Scope) => a.kind === b.kind && (a.kind === "all" || (b.kind !== "all" && a.id === b.id));

export function inScope(d: DocumentInfo, scope: Scope): boolean {
  if (scope.kind === "all") return true;
  if (scope.kind === "doc") return d.id === scope.id;
  return d.folderId === scope.id;
}

export function scopeInfo(scope: Scope, documents: DocumentInfo[], folders: Folder[]): ScopeInfo {
  const n = documents.filter((d) => inScope(d, scope)).length;
  const count = `${n} doc${n === 1 ? "" : "s"}`;
  if (scope.kind === "all") return { name: "All documents", phrase: "all documents", count, n, dot: ALL_DOT };
  if (scope.kind === "doc") {
    const d = documents.find((x) => x.id === scope.id);
    return { name: d ? d.name : "Deleted file", phrase: d ? d.name : "a deleted file", count: "1 file", n, dot: FILE_DOT };
  }
  const f = folders.find((x) => x.id === scope.id);
  const name = f?.name ?? "Folder";
  return { name, phrase: `the ${name} folder`, count, n, dot: f ? dotStyle(FOLDER_HEX[f.color]) : ALL_DOT };
}

export type ScopeItem =
  | { kind: "heading"; name: string }
  | { kind: "item"; scope: Scope; name: string; mark: string; dot: CSSProperties };

const FILES_SHOWN = 8;

/** The rows of a scope menu: All documents, the folders, then up to 8 files, filtered by `query`. */
export function scopeItems(scope: Scope, documents: DocumentInfo[], folders: Folder[], query: string): ScopeItem[] {
  const q = query.trim().toLowerCase();
  const matches = (name: string) => !q || name.toLowerCase().includes(q);
  const shownFolders = folders.filter((f) => !f.pending && matches(f.name));
  const fileMatches = documents.filter((d) => matches(d.name));
  const files = fileMatches.slice(0, FILES_SHOWN);
  const item = (s: Scope, name: string, dot: CSSProperties): ScopeItem => ({
    kind: "item",
    scope: s,
    name,
    dot,
    mark: sameScope(s, scope) ? "✓" : String(scopeInfo(s, documents, folders).n),
  });
  return [
    item({ kind: "all" }, "All documents", ALL_DOT),
    ...(shownFolders.length ? [{ kind: "heading" as const, name: "Folders" }] : []),
    ...shownFolders.map((f) => item({ kind: "folder", id: f.id }, f.name, dotStyle(FOLDER_HEX[f.color]))),
    ...(files.length
      ? [{ kind: "heading" as const, name: files.length < fileMatches.length ? `One file · ${files.length} of ${fileMatches.length}, type to find more` : "One file" }]
      : []),
    ...files.map((d) => item({ kind: "doc", id: d.id }, d.name, FILE_DOT)),
  ];
}

/** A scope as a stable string, for keys and storage. */
export const scopeKey = (s: Scope) => (s.kind === "all" ? "all" : `${s.kind}:${s.id}`);
