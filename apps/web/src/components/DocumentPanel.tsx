"use client";

import { useRef, useState } from "react";
import { api, formatBytes } from "@/lib/api";
import type { DocumentInfo, Features } from "@/lib/types";

interface Props {
  documents: DocumentInfo[];
  features: Features;
  selected: Set<string>;
  onToggle: (id: string) => void;
  onChanged: () => void;
  onDeleted: () => void;
}

export function DocumentPanel({ documents, features, selected, onToggle, onChanged, onDeleted }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const versionInput = useRef<HTMLInputElement>(null);
  const [versionTarget, setVersionTarget] = useState<DocumentInfo | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  const accept = features.fileTypes.join(",");

  async function uploadFiles(files: FileList | File[], target?: DocumentInfo) {
    setNotice(null);
    for (const file of Array.from(files)) {
      if (file.size > features.maxUploadMb * 1024 * 1024) {
        setNotice({ tone: "error", text: `${file.name} is larger than ${features.maxUploadMb} MB.` });
        continue;
      }
      setBusy(`Reading ${file.name}…`);
      const form = new FormData();
      form.append("file", file);
      try {
        const res = await api<{ replaced: boolean; version: number; document: DocumentInfo }>(
          target ? `/documents/${target.id}/versions` : "/documents",
          { method: "POST", body: form },
        );
        setNotice({
          tone: "ok",
          text: res.replaced
            ? `${file.name} is now version ${res.version} of "${res.document.name}". Answers use only this version.`
            : `${file.name} is ready (${res.document.pages} page${res.document.pages === 1 ? "" : "s"}).`,
        });
      } catch (err) {
        setNotice({ tone: "error", text: `${file.name}: ${(err as Error).message}` });
      }
    }
    setBusy(null);
    onChanged();
  }

  async function remove(doc: DocumentInfo) {
    const ok = window.confirm(
      `Delete "${doc.name}" permanently?\n\nIts text, all its versions and any answers that quoted it will be deleted. This can't be undone.`,
    );
    if (!ok) return;
    setBusy(`Deleting ${doc.name}…`);
    try {
      await api(`/documents/${doc.id}`, { method: "DELETE" });
      setNotice({ tone: "ok", text: `Deleted "${doc.name}".` });
    } catch (err) {
      setNotice({ tone: "error", text: (err as Error).message });
    }
    setBusy(null);
    onDeleted();
  }

  return (
    <aside className="flex h-full flex-col border-r border-slate-200 bg-white">
      <div className="p-4">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (e.dataTransfer.files.length) void uploadFiles(e.dataTransfer.files);
          }}
          className={`rounded-lg border-2 border-dashed p-4 text-center transition ${
            dragging ? "border-indigo-500 bg-indigo-50" : "border-slate-300"
          }`}
        >
          <p className="text-sm text-slate-600">Drop files here or</p>
          <button
            type="button"
            disabled={!!busy}
            onClick={() => fileInput.current?.click()}
            className="mt-2 rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            Upload documents
          </button>
          <p className="mt-2 text-xs text-slate-500">
            PDF, Word (.docx), TXT, Markdown, CSV · up to {features.maxUploadMb} MB
          </p>
          <p className="mt-1 text-xs text-slate-500">Same file name again = new version.</p>
          <input
            ref={fileInput}
            type="file"
            multiple
            accept={accept}
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) void uploadFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={versionInput}
            type="file"
            accept={accept}
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length && versionTarget) void uploadFiles(e.target.files, versionTarget);
              e.target.value = "";
            }}
          />
        </div>
        {busy && <p className="mt-3 text-sm text-slate-600">{busy}</p>}
        {notice && (
          <p
            role="status"
            className={`mt-3 rounded-md px-3 py-2 text-sm ${
              notice.tone === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"
            }`}
          >
            {notice.text}
          </p>
        )}
      </div>

      <div className="flex items-baseline justify-between px-4">
        <h2 className="text-sm font-semibold text-slate-700">Your documents</h2>
        <span className="text-xs text-slate-500">
          {selected.size ? `Asking ${selected.size} selected` : "Asking all"}
        </span>
      </div>
      <ul className="mt-2 flex-1 space-y-2 overflow-y-auto px-4 pb-4">
        {documents.length === 0 && (
          <li className="rounded-md bg-slate-50 p-3 text-sm text-slate-500">
            Nothing here yet. Your files are private to your account.
          </li>
        )}
        {documents.map((doc) => (
          <li key={doc.id} className="rounded-lg border border-slate-200 p-3">
            <div className="flex items-start gap-2">
              <input
                type="checkbox"
                aria-label={`Ask only about ${doc.name}`}
                title="Ask only about the selected documents"
                checked={selected.has(doc.id)}
                onChange={() => onToggle(doc.id)}
                className="mt-1 h-4 w-4 accent-indigo-600"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium" title={doc.name}>
                  {doc.name}
                </p>
                <p className="text-xs text-slate-500">
                  v{doc.currentVersion} · {doc.pages} page{doc.pages === 1 ? "" : "s"} · {formatBytes(doc.sizeBytes)} ·{" "}
                  {new Date(doc.updatedAt).toLocaleDateString()}
                </p>
              </div>
            </div>
            {doc.warnings.map((w) => (
              <p key={w} className="mt-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">
                {w}
              </p>
            ))}
            {doc.summary ? (
              <details className="mt-2 text-xs text-slate-600">
                <summary className="cursor-pointer select-none text-slate-500">What&apos;s in it</summary>
                <p className="mt-1 whitespace-pre-line">{doc.summary}</p>
                <p className="mt-1 text-[11px] text-slate-400">AI-written overview; check answers against the cited text.</p>
              </details>
            ) : null}
            {doc.history.length > 1 && (
              <details className="mt-1 text-xs text-slate-500">
                <summary className="cursor-pointer select-none">Version history</summary>
                <ul className="mt-1 space-y-0.5">
                  {doc.history.map((h) => (
                    <li key={h.version}>
                      v{h.version}: {h.filename} · {new Date(h.uploadedAt).toLocaleString()}
                      {h.version === doc.currentVersion ? " (current)" : " (text deleted)"}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <div className="mt-2 flex gap-3 text-xs">
              <button
                type="button"
                disabled={!!busy}
                onClick={() => {
                  setVersionTarget(doc);
                  versionInput.current?.click();
                }}
                className="font-medium text-indigo-600 hover:underline disabled:opacity-50"
              >
                Upload new version
              </button>
              <button
                type="button"
                disabled={!!busy}
                onClick={() => void remove(doc)}
                className="font-medium text-red-600 hover:underline disabled:opacity-50"
              >
                Delete
              </button>
            </div>
          </li>
        ))}
      </ul>
    </aside>
  );
}
