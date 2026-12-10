"use client";

import { useState } from "react";
import { formatBytes } from "@/lib/api";
import type { DocumentInfo, Features, Usage } from "@/lib/types";
import { FileBadge, Spinner } from "./ui";

export interface UploadItem {
  id: string;
  name: string;
  stage: "queued" | "sending" | "reading" | "done" | "error";
  progress: number;
  message: string;
}

interface Props {
  documents: DocumentInfo[];
  features: Features;
  usage: Usage | null;
  selected: Set<string>;
  uploads: UploadItem[];
  busy: boolean;
  onToggle: (id: string) => void;
  onClearSelection: () => void;
  onPickFiles: () => void;
  onDropFiles: (files: FileList) => void;
  onPickVersion: (doc: DocumentInfo) => void;
  onDelete: (doc: DocumentInfo) => void;
  onDismissUpload: (id: string) => void;
}

const INJECTION_PREFIX = "This document contains text that reads like instructions to an AI";

function UploadRow({ item, onDismiss }: { item: UploadItem; onDismiss: () => void }) {
  const tone =
    item.stage === "error"
      ? "border-red-200 bg-red-50 text-red-800"
      : item.stage === "done"
        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
        : "border-slate-200 bg-white text-slate-700";
  return (
    <li className={`rounded-lg border px-3 py-2 text-xs ${tone}`}>
      <div className="flex items-center gap-2">
        {(item.stage === "sending" || item.stage === "reading") && <Spinner className="h-3.5 w-3.5 text-indigo-600" />}
        <span className="min-w-0 flex-1 truncate font-medium" title={item.name}>
          {item.name}
        </span>
        {(item.stage === "done" || item.stage === "error") && (
          <button type="button" onClick={onDismiss} className="text-current opacity-60 hover:opacity-100" aria-label="Dismiss">
            ×
          </button>
        )}
      </div>
      <p className="mt-0.5">{item.message}</p>
      {item.stage === "sending" && (
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-slate-100">
          <div className="h-full rounded-full bg-indigo-500 transition-all" style={{ width: `${Math.round(item.progress * 100)}%` }} />
        </div>
      )}
    </li>
  );
}

const MAX_UPLOAD_ROWS = 6;
const stageOrder: Record<UploadItem["stage"], number> = { sending: 0, reading: 0, error: 1, queued: 2, done: 3 };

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
    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700" aria-live="polite">
      <p className="font-medium">
        {pending > 0 ? `Uploading ${uploads.length} files, one at a time` : `${uploads.length} files processed`}
      </p>
      <p className="mt-0.5">
        {done} ready{failed > 0 ? ` · ${failed} failed` : ""}
        {pending > 0 ? ` · ${pending} to go` : ""}
      </p>
      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-slate-200">
        <div className="h-full rounded-full bg-indigo-500 transition-all" style={{ width: `${Math.round(((done + failed) / uploads.length) * 100)}%` }} />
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
  const tone = fullest >= 1 ? "bg-red-500" : fullest >= 0.9 ? "bg-amber-500" : "bg-indigo-500";
  return (
    <div className="px-4 pt-2" aria-label="Storage used">
      <div className="flex justify-between gap-2 text-[11px] text-slate-500">
        <span>
          {usage.documents.used} of {usage.documents.limit} documents
        </span>
        <span>
          {formatBytes(usage.storageBytes.used)} of {formatBytes(usage.storageBytes.limit)}
        </span>
      </div>
      <div
        className="mt-1 h-1 overflow-hidden rounded-full bg-slate-100"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(fullest * 100)}
      >
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.round(fullest * 100)}%` }} />
      </div>
    </div>
  );
}

export function DocumentPanel(props: Props) {
  const { documents, features, usage, selected, uploads, busy } = props;
  const [dragging, setDragging] = useState(false);
  const blocked = uploadBlockedReason(usage);

  return (
    <aside className="flex h-full flex-col border-r border-slate-200 bg-white">
      <div className="space-y-3 p-4">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (e.dataTransfer.files.length && !blocked) props.onDropFiles(e.dataTransfer.files);
          }}
          className={`rounded-xl border-2 border-dashed px-4 py-5 text-center transition ${
            dragging ? "border-indigo-500 bg-indigo-50" : "border-slate-200 bg-slate-50/60"
          }`}
        >
          <button type="button" disabled={busy || !!blocked} onClick={props.onPickFiles} className="btn-primary">
            <svg viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor" aria-hidden>
              <path d="M10 3a1 1 0 0 1 .7.3l4 4a1 1 0 1 1-1.4 1.4L11 6.4V13a1 1 0 1 1-2 0V6.4L6.7 8.7a1 1 0 0 1-1.4-1.4l4-4A1 1 0 0 1 10 3Zm-6 12a1 1 0 0 1 1 1v1h10v-1a1 1 0 1 1 2 0v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2a1 1 0 0 1 1-1Z" />
            </svg>
            Upload documents
          </button>
          {blocked ? (
            <p className="mt-2 text-xs text-amber-800" role="status">
              {blocked}
            </p>
          ) : (
            <>
              <p className="mt-2 text-xs text-slate-500">or drop files here</p>
              <p className="mt-1 text-[11px] text-slate-400">
                PDF, Word, TXT, Markdown, CSV · up to {features.maxUploadMb} MB each
              </p>
            </>
          )}
        </div>
        {uploads.length > MAX_UPLOAD_ROWS && <UploadSummary uploads={uploads} />}
        {uploads.length > 0 && (
          <ul className="space-y-2" aria-live="polite">
            {visibleUploads(uploads).map((u) => (
              <UploadRow key={u.id} item={u} onDismiss={() => props.onDismissUpload(u.id)} />
            ))}
          </ul>
        )}
      </div>

      <div className="flex items-center justify-between border-t border-slate-100 px-4 pt-3">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          Your documents {documents.length > 0 && <span className="text-slate-400">({documents.length})</span>}
        </h2>
        {selected.size > 0 && (
          <button type="button" onClick={props.onClearSelection} className="text-xs text-indigo-600 hover:underline">
            Clear selection
          </button>
        )}
      </div>
      {usage && <UsageMeter usage={usage} />}
      <ul className="mt-2 flex-1 space-y-2 overflow-y-auto px-4 pb-4">
        {documents.length === 0 && (
          <li className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-sm text-slate-500">
            No documents yet. Files you upload are private to your account.
          </li>
        )}
        {documents.map((doc) => {
          const isSelected = selected.has(doc.id);
          const injection = doc.warnings.find((w) => w.startsWith(INJECTION_PREFIX));
          const otherWarnings = doc.warnings.filter((w) => w !== injection);
          return (
            <li
              key={doc.id}
              className={`group rounded-xl border p-3 transition ${
                isSelected ? "border-indigo-300 bg-indigo-50/50 ring-1 ring-indigo-200" : "border-slate-200 hover:border-slate-300"
              }`}
            >
              <div className="flex items-start gap-3">
                <FileBadge name={doc.name} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-slate-900" title={doc.name}>
                    {doc.name}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    <span className="rounded bg-slate-100 px-1 font-medium text-slate-600">v{doc.currentVersion}</span> ·{" "}
                    {doc.pages} page{doc.pages === 1 ? "" : "s"} · {formatBytes(doc.sizeBytes)}
                  </p>
                </div>
              </div>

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
                <details className="mt-2 text-xs text-slate-600">
                  <summary className="cursor-pointer select-none text-slate-500 hover:text-slate-700">What&apos;s in it</summary>
                  <p className="mt-1 whitespace-pre-line">{doc.summary}</p>
                  <p className="mt-1 text-[11px] text-slate-400">AI-written overview. Answers always cite the text itself.</p>
                </details>
              )}
              {doc.history.length > 1 && (
                <details className="mt-2 text-xs text-slate-500">
                  <summary className="cursor-pointer select-none hover:text-slate-700">
                    Version history ({doc.history.length})
                  </summary>
                  <ol className="mt-1 space-y-0.5">
                    {doc.history.map((h) => (
                      <li key={h.version} className={h.version === doc.currentVersion ? "text-slate-700" : "text-slate-400"}>
                        v{h.version} · {new Date(h.uploadedAt).toLocaleString()}
                        {h.version === doc.currentVersion ? " · current" : " · text deleted"}
                      </li>
                    ))}
                  </ol>
                </details>
              )}

              <div className="mt-3 flex items-center gap-1 border-t border-slate-100 pt-2 text-xs">
                <label className="mr-auto inline-flex cursor-pointer select-none items-center gap-1.5 text-slate-600">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => props.onToggle(doc.id)}
                    className="h-3.5 w-3.5 accent-indigo-600"
                  />
                  Ask only this
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => props.onPickVersion(doc)}
                  className="btn-ghost text-xs"
                  title="Replace with a newer file. Answers will use only the new version."
                >
                  New version
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => props.onDelete(doc)}
                  className="btn-ghost text-xs text-red-600 hover:bg-red-50 hover:text-red-700"
                >
                  Delete
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
