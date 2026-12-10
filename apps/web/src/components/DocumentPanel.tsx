"use client";

import { useState } from "react";
import { formatBytes } from "@/lib/api";
import type { DocumentInfo, Features, Folder, Scope, Usage } from "@/lib/types";
import { DOC_DRAG_TYPE, FolderList, FolderNameField } from "./FolderList";
import { CheckIcon, FileBadge, FolderDot, MenuButton, MenuItem, Skeleton, Spinner } from "./ui";

export interface UploadItem {
  id: string;
  name: string;
  stage: "queued" | "sending" | "reading" | "indexing" | "done" | "error";
  progress: number;
  message: string;
  /** Set while the row animates out. */
  leaving?: boolean;
}

export interface FolderSuggestionView {
  name: string;
  reason: string;
  folderId: string | null;
}

interface Props {
  documents: DocumentInfo[];
  /** The documents in the current scope, in list order. */
  visible: DocumentInfo[];
  docsLoaded: boolean;
  features: Features;
  usage: Usage | null;
  selected: Set<string>;
  uploads: UploadItem[];
  busy: boolean;
  /** Ids of documents animating out after a delete. */
  leaving: Set<string>;
  folders: Folder[];
  foldersLoaded: boolean;
  folderLimit: number;
  scope: Scope;
  suggestions: Map<string, FolderSuggestionView>;
  onScope: (scope: Scope) => void;
  onCreateFolder: (name: string, moveDocumentId?: string) => void;
  onRenameFolder: (folder: Folder, name: string) => void;
  onDeleteFolder: (folder: Folder) => void;
  onMove: (documentId: string, folderId: string | null) => void;
  onAcceptSuggestion: (doc: DocumentInfo, suggestion: FolderSuggestionView) => void;
  onDismissSuggestion: (doc: DocumentInfo) => void;
  onToggle: (id: string) => void;
  onClearSelection: () => void;
  onPickFiles: () => void;
  onDropFiles: (files: FileList) => void;
  onPickVersion: (doc: DocumentInfo) => void;
  onDelete: (doc: DocumentInfo) => void;
  onDismissUpload: (id: string) => void;
}

const INJECTION_PREFIX = "This document contains text that reads like instructions to an AI";

const STEPS = [
  { key: "sending", label: "Upload" },
  { key: "reading", label: "Read" },
  { key: "indexing", label: "Index" },
] as const;

/** 0 to 3: how many of upload, read and index are finished (fractions while uploading). */
function stepProgress(item: UploadItem): number {
  switch (item.stage) {
    case "queued":
      return 0;
    case "sending":
      return item.progress;
    case "reading":
      return 1.5;
    case "indexing":
      return 2.5;
    default:
      return 3;
  }
}

function UploadRow({ item, onDismiss }: { item: UploadItem; onDismiss: () => void }) {
  const working = item.stage === "sending" || item.stage === "reading" || item.stage === "indexing";
  const tone =
    item.stage === "error"
      ? "border-red-200 bg-red-50 text-red-900"
      : item.stage === "done"
        ? "border-accent-200 bg-accent-50 text-accent-800"
        : "border-sand-200 bg-white text-sand-800";
  const p = stepProgress(item);
  return (
    <li className={`rounded-xl border px-3 py-2 text-xs ${tone} ${item.leaving ? "row-leaving" : "animate-rise"}`}>
      <div className="flex items-center gap-2">
        {working && <Spinner className="h-3.5 w-3.5 text-accent-600" />}
        {item.stage === "done" && (
          <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-accent-600 text-white animate-pop">
            <CheckIcon className="h-2.5 w-2.5" />
          </span>
        )}
        {item.stage === "error" && (
          <span aria-hidden className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-red-700 text-[10px] font-bold text-white">
            !
          </span>
        )}
        <span className="min-w-0 flex-1 truncate font-medium" title={item.name}>
          {item.name}
        </span>
        {(item.stage === "done" || item.stage === "error") && (
          <button type="button" onClick={onDismiss} className="tap -my-1 rounded px-1 text-current opacity-60 hover:opacity-100" aria-label={`Dismiss ${item.name}`}>
            ×
          </button>
        )}
      </div>
      <p className="mt-0.5">{item.message}</p>
      {item.stage !== "done" && item.stage !== "error" && (
        <div className="mt-1.5 grid grid-cols-3 gap-1" aria-hidden>
          {STEPS.map((s, i) => (
            <div key={s.key}>
              <div className="h-1 overflow-hidden rounded-full bg-sand-150">
                <div
                  className={`meter h-full rounded-full bg-accent-600 ${p > i && p < i + 1 && i > 0 ? "breathe" : ""}`}
                  style={{ transform: `scaleX(${Math.max(0, Math.min(1, p - i))})` }}
                />
              </div>
              <p className={`mt-0.5 text-[10px] ${p > i ? "text-sand-800" : "text-sand-400"}`}>{s.label}</p>
            </div>
          ))}
        </div>
      )}
    </li>
  );
}

const MAX_UPLOAD_ROWS = 6;
const stageOrder: Record<UploadItem["stage"], number> = { sending: 0, reading: 0, indexing: 0, error: 1, queued: 2, done: 3 };

/** In a big batch, show the file in progress and any failures first, then what's next, then what finished. */
function visibleUploads(uploads: UploadItem[]): UploadItem[] {
  if (uploads.length <= MAX_UPLOAD_ROWS) return uploads;
  return uploads
    .map((u, i) => ({ u, i }))
    .sort((a, b) => stageOrder[a.u.stage] - stageOrder[b.u.stage] || a.i - b.i)
    .slice(0, MAX_UPLOAD_ROWS)
    .map(({ u }) => u);
}

function UploadSummary({ uploads }: { uploads: UploadItem[] }) {
  const done = uploads.filter((u) => u.stage === "done").length;
  const failed = uploads.filter((u) => u.stage === "error").length;
  const pending = uploads.length - done - failed;
  return (
    <div className="animate-rise rounded-xl border border-sand-200 bg-sand-50 px-3 py-2 text-xs text-sand-700" aria-live="polite">
      <p className="font-medium">
        {pending > 0 ? `Uploading ${uploads.length} files, one at a time` : `${uploads.length} files processed`}
      </p>
      <p className="mt-0.5">
        {done} ready{failed > 0 ? ` · ${failed} failed` : ""}
        {pending > 0 ? ` · ${pending} to go` : ""}
      </p>
      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-sand-200">
        <div className="meter h-full rounded-full bg-accent-600" style={{ transform: `scaleX(${(done + failed) / uploads.length})` }} />
      </div>
    </div>
  );
}

/** Why new uploads are off right now, or null when they're allowed. New versions of existing documents still go through. */
export function uploadBlockedReason(usage: Usage | null): string | null {
  if (!usage) return null;
  if (usage.documents.used >= usage.documents.limit) {
    return `You've reached the ${usage.documents.limit}-document limit. Delete a document to upload another.`;
  }
  if (usage.storageBytes.used >= usage.storageBytes.limit) {
    return `Your ${formatBytes(usage.storageBytes.limit)} of storage is full. Delete a document to make room.`;
  }
  return null;
}

function UsageMeter({ usage }: { usage: Usage }) {
  const docs = usage.documents.used / usage.documents.limit;
  const bytes = usage.storageBytes.used / usage.storageBytes.limit;
  const fullest = Math.min(1, Math.max(docs, bytes));
  const tone = fullest >= 1 ? "bg-red-600" : fullest >= 0.9 ? "bg-amber-500" : "bg-sand-700";
  return (
    <div className="px-4 pt-1" aria-label="Storage used">
      <div className="flex justify-between gap-2 font-mono text-[10.5px] text-sand-500">
        <span>
          {usage.documents.used} of {usage.documents.limit} documents
        </span>
        <span>
          {formatBytes(usage.storageBytes.used)} of {formatBytes(usage.storageBytes.limit)}
        </span>
      </div>
      <div
        className="mt-1 h-1 overflow-hidden rounded-full bg-sand-150"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(fullest * 100)}
      >
        <div className={`meter h-full rounded-full ${tone}`} style={{ transform: `scaleX(${fullest})` }} />
      </div>
    </div>
  );
}

function DocumentSkeleton() {
  return (
    <ul className="space-y-2 px-3 pb-4" aria-label="Loading documents">
      {["w-40", "w-32", "w-44", "w-28"].map((w) => (
        <li key={w} className="flex items-center gap-3 rounded-xl border border-sand-200 bg-white p-3">
          <Skeleton className="h-9 w-9" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className={`h-3 ${w}`} />
            <Skeleton className="h-2.5 w-24" />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** The "Move to" menu for one document: Unfiled, each folder, and "New folder…" which creates and moves at once. */
function MoveMenu({ doc, folders, folderLimit, onMove, onCreateFolder }: {
  doc: DocumentInfo;
  folders: Folder[];
  folderLimit: number;
  onMove: (documentId: string, folderId: string | null) => void;
  onCreateFolder: (name: string, moveDocumentId?: string) => void;
}) {
  const [naming, setNaming] = useState(false);
  return (
    <MenuButton
      label={`Move ${doc.name} to a folder`}
      title="Move to a folder"
      menuClassName="w-60"
      triggerClassName="btn-ghost tap text-xs"
      trigger={<>Move</>}
    >
      {(close) => (
        <>
          <p className="px-3 pb-1 pt-1.5 text-[11px] font-medium text-sand-500">Move to</p>
          <MenuItem
            disabled={doc.folderId === null}
            onSelect={() => {
              close();
              onMove(doc.id, null);
            }}
          >
            <span aria-hidden className="inline-block h-2 w-2 rounded-[3px] border-[1.5px] border-dashed border-sand-500" />
            <span className="flex-1">Unfiled</span>
            {doc.folderId === null && <CheckIcon className="h-3.5 w-3.5 text-accent-600" />}
          </MenuItem>
          {folders
            .filter((f) => !f.pending)
            .map((f) => (
              <MenuItem
                key={f.id}
                disabled={doc.folderId === f.id}
                onSelect={() => {
                  close();
                  onMove(doc.id, f.id);
                }}
              >
                <FolderDot color={f.color} />
                <span className="flex-1 truncate">{f.name}</span>
                {doc.folderId === f.id && <CheckIcon className="h-3.5 w-3.5 text-accent-600" />}
              </MenuItem>
            ))}
          <div className="my-1 border-t border-sand-100" />
          {naming ? (
            <div className="px-2 pb-1.5">
              <FolderNameField
                folders={folders}
                label="New folder name"
                onCancel={() => setNaming(false)}
                onSave={(name) => {
                  setNaming(false);
                  close();
                  onCreateFolder(name, doc.id);
                }}
              />
            </div>
          ) : (
            <MenuItem disabled={folders.length >= folderLimit} onSelect={() => setNaming(true)}>
              <span aria-hidden className="w-2 text-center">+</span>
              {folders.length >= folderLimit ? `Folder limit reached (${folderLimit})` : "New folder…"}
            </MenuItem>
          )}
        </>
      )}
    </MenuButton>
  );
}

export function DocumentPanel(props: Props) {
  const { documents, visible, docsLoaded, features, usage, selected, uploads, busy, folders, scope } = props;
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [draggingDoc, setDraggingDoc] = useState(false);
  const blocked = uploadBlockedReason(usage);
  const folderById = new Map(folders.map((f) => [f.id, f]));
  const counts = new Map<string, number>();
  for (const d of documents) if (d.folderId) counts.set(d.folderId, (counts.get(d.folderId) ?? 0) + 1);
  const unfiled = documents.filter((d) => !d.folderId).length;
  const scopeFolder = scope.kind === "folder" ? folderById.get(scope.id) : undefined;
  const listTitle = scope.kind === "folder" ? (scopeFolder?.name ?? "Folder") : scope.kind === "unfiled" ? "Unfiled" : "All documents";

  return (
    <div className="flex h-full flex-col bg-sand-100/60">
      <div className="space-y-3 p-3">
        <div
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            setDraggingFiles(true);
          }}
          onDragLeave={() => setDraggingFiles(false)}
          onDrop={(e) => {
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            setDraggingFiles(false);
            if (e.dataTransfer.files.length && !blocked) props.onDropFiles(e.dataTransfer.files);
          }}
          className={`rounded-xl border-2 border-dashed px-4 py-4 text-center transition-colors duration-[var(--motion-base)] ${
            draggingFiles ? "border-accent-600 bg-accent-50" : "border-sand-200 bg-white/60"
          }`}
        >
          <button type="button" disabled={busy || !!blocked} onClick={props.onPickFiles} className="btn-primary tap">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
              <path d="M12 16V4m0 0-4 4m4-4 4 4M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
            </svg>
            Upload documents
          </button>
          {blocked ? (
            <p className="mt-2 text-xs text-amber-800" role="status">
              {blocked}
            </p>
          ) : (
            <p className="mt-2 text-[11px] text-sand-500">
              or drop files here · PDF, Word, TXT, Markdown, CSV · up to {features.maxUploadMb} MB each
              {scopeFolder ? ` · new files go to ${scopeFolder.name}` : ""}
            </p>
          )}
        </div>
        {uploads.length > MAX_UPLOAD_ROWS && <UploadSummary uploads={uploads} />}
        {uploads.length > 0 && (
          <ul className="space-y-2" aria-live="polite" aria-label="Uploads">
            {visibleUploads(uploads).map((u) => (
              <UploadRow key={u.id} item={u} onDismiss={() => props.onDismissUpload(u.id)} />
            ))}
          </ul>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <FolderList
          folders={folders}
          counts={counts}
          total={documents.length}
          unfiled={unfiled}
          limit={props.folderLimit}
          loaded={props.foldersLoaded && docsLoaded}
          scope={scope}
          dragging={draggingDoc}
          onSelect={props.onScope}
          onCreate={(name) => props.onCreateFolder(name)}
          onRename={props.onRenameFolder}
          onDelete={props.onDeleteFolder}
          onDropDocument={(id, folderId) => {
            setDraggingDoc(false);
            props.onMove(id, folderId);
          }}
        />

        <div className="flex items-center justify-between px-4 pb-1 pt-4">
          <h2 className="flex min-w-0 items-center gap-2 text-[11.5px] font-medium text-sand-600">
            {scopeFolder && <FolderDot color={scopeFolder.color} />}
            <span className="truncate">{listTitle}</span>
            {docsLoaded && <span className="font-mono text-sand-400">{visible.length}</span>}
          </h2>
          {selected.size > 0 ? (
            <button type="button" onClick={props.onClearSelection} className="press text-xs text-accent-700 hover:underline">
              Clear selection
            </button>
          ) : (
            folders.length > 0 &&
            visible.length > 0 && <span className="hidden text-[11px] text-sand-400 md:inline">Drag onto a folder to move</span>
          )}
        </div>
        {usage && scope.kind === "all" && <UsageMeter usage={usage} />}
        {!docsLoaded ? (
          <DocumentSkeleton />
        ) : (
          <ul className="mt-2 space-y-2 px-3 pb-4">
            {visible.length === 0 && (
              <li className="animate-fade rounded-xl border border-dashed border-sand-300 p-4 text-center text-sm text-sand-600">
                {documents.length === 0
                  ? "No documents yet. Files you upload are private to your account."
                  : scope.kind === "folder"
                    ? "No documents in this folder yet. Drag one here, or use Move on a document."
                    : "Every document is in a folder."}
              </li>
            )}
            {visible.map((doc) => {
              const isSelected = selected.has(doc.id);
              const injection = doc.warnings.find((w) => w.startsWith(INJECTION_PREFIX));
              const otherWarnings = doc.warnings.filter((w) => w !== injection);
              const folder = doc.folderId ? folderById.get(doc.folderId) : undefined;
              const suggestion = props.suggestions.get(doc.id);
              return (
                <li
                  key={doc.id}
                  draggable={folders.length > 0}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(DOC_DRAG_TYPE, doc.id);
                    e.dataTransfer.effectAllowed = "move";
                    setDraggingDoc(true);
                  }}
                  onDragEnd={() => setDraggingDoc(false)}
                  className={`group rounded-xl border bg-white p-3 transition-[border-color,box-shadow] duration-[var(--motion-base)] ${
                    props.leaving.has(doc.id) ? "row-leaving" : "animate-rise"
                  } ${isSelected ? "border-accent-300 ring-1 ring-accent-200" : "border-sand-200 hover:border-sand-300"}`}
                >
                  <div className="flex items-start gap-3">
                    <FileBadge name={doc.name} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-sand-900" title={doc.name}>
                        {doc.name}
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-sand-500">
                        <span className="rounded bg-sand-100 px-1 font-mono text-[10.5px] font-medium text-sand-700">v{doc.currentVersion}</span>
                        <span>
                          {doc.pages} page{doc.pages === 1 ? "" : "s"} · {formatBytes(doc.sizeBytes)}
                        </span>
                        {folder && scope.kind !== "folder" && (
                          <span className="inline-flex items-center gap-1">
                            · <FolderDot color={folder.color} size={6} />
                            <span className="max-w-24 truncate">{folder.name}</span>
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  {suggestion && !doc.folderId && (
                    <div className="animate-rise mt-2 flex items-center gap-2 rounded-lg border border-sand-200 bg-sand-50 px-2 py-1.5 text-xs">
                      <span className="min-w-0 flex-1 text-sand-700" title={`Suggested because ${suggestion.reason}.`}>
                        Suggested folder: <span className="font-medium text-sand-900">{suggestion.name}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => props.onAcceptSuggestion(doc, suggestion)}
                        aria-label={`Move to suggested folder ${suggestion.name}`}
                        className="press tap rounded-md border border-sand-200 bg-white px-2 py-0.5 font-medium text-sand-900 hover:bg-sand-100"
                      >
                        Move
                      </button>
                      <button
                        type="button"
                        onClick={() => props.onDismissSuggestion(doc)}
                        aria-label="Dismiss suggestion"
                        className="tap rounded px-1 text-sand-500 hover:text-sand-900"
                      >
                        ×
                      </button>
                    </div>
                  )}

                  {injection && (
                    <details className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">
                      <summary className="cursor-pointer select-none font-medium">Contains instructions aimed at AI: ignored</summary>
                      <p className="mt-1 text-amber-800">{injection}</p>
                    </details>
                  )}
                  {otherWarnings.map((w) => (
                    <p key={w} className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">
                      {w}
                    </p>
                  ))}
                  {doc.summary && (
                    <details className="mt-2 text-xs text-sand-600">
                      <summary className="cursor-pointer select-none text-sand-500 hover:text-sand-700">What&apos;s in it</summary>
                      <p className="animate-fade mt-1 whitespace-pre-line">{doc.summary}</p>
                      <p className="mt-1 text-[11px] text-sand-400">AI-written overview. Answers always cite the text itself.</p>
                    </details>
                  )}
                  {doc.history.length > 1 && (
                    <details className="mt-2 text-xs text-sand-500">
                      <summary className="cursor-pointer select-none hover:text-sand-700">Version history ({doc.history.length})</summary>
                      <ol className="animate-fade mt-1 space-y-0.5">
                        {doc.history.map((h) => (
                          <li key={h.version} className={h.version === doc.currentVersion ? "text-sand-700" : "text-sand-400"}>
                            v{h.version} · {new Date(h.uploadedAt).toLocaleString()}
                            {h.version === doc.currentVersion ? " · current" : " · text deleted"}
                          </li>
                        ))}
                      </ol>
                    </details>
                  )}

                  <div className="mt-2.5 flex items-center gap-0.5 border-t border-sand-100 pt-2 text-xs">
                    <label className="tap mr-auto inline-flex cursor-pointer select-none items-center gap-1.5 text-sand-600">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => props.onToggle(doc.id)}
                        className="h-3.5 w-3.5 accent-accent-600"
                      />
                      Ask only this
                    </label>
                    <MoveMenu
                      doc={doc}
                      folders={folders}
                      folderLimit={props.folderLimit}
                      onMove={props.onMove}
                      onCreateFolder={props.onCreateFolder}
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => props.onPickVersion(doc)}
                      className="btn-ghost tap text-xs"
                      title="Replace with a newer file. Answers will use only the new version."
                    >
                      New version
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => props.onDelete(doc)}
                      className="btn-ghost tap text-xs text-red-700 hover:bg-red-50 hover:text-red-800"
                    >
                      Delete
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
