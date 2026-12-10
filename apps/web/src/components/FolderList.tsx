"use client";

import { useState } from "react";
import { usePresence } from "@/lib/motion";
import type { Folder, Scope } from "@/lib/types";
import { FolderDot, MenuButton, MenuItem, Skeleton } from "./ui";

export const DOC_DRAG_TYPE = "application/x-sourced-document";
export const MAX_FOLDER_NAME = 40;

/** Same rules as the server: trimmed, 1 to 40 characters, not a sidebar row, unique ignoring case. Null when fine. */
export function folderNameProblem(raw: string, folders: Folder[], exceptId?: string): string | null {
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name) return "Give the folder a name.";
  if ([...name].length > MAX_FOLDER_NAME) return `Up to ${MAX_FOLDER_NAME} characters.`;
  const key = name.toLowerCase();
  if (key === "all documents" || key === "unfiled") return "That name is already a row here.";
  if (folders.some((f) => f.id !== exceptId && f.name.toLowerCase() === key)) return `You already have "${name}".`;
  return null;
}

interface NameFieldProps {
  initial?: string;
  folders: Folder[];
  exceptId?: string;
  label: string;
  onSave: (name: string) => void;
  onCancel: () => void;
}

/** Inline name field: Enter saves, Escape cancels, leaving an untouched field cancels. */
export function FolderNameField({ initial = "", folders, exceptId, label, onSave, onCancel }: NameFieldProps) {
  const [value, setValue] = useState(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const save = () => {
    const issue = folderNameProblem(value, folders, exceptId);
    if (issue) {
      setProblem(issue);
      return;
    }
    onSave(value.replace(/\s+/g, " ").trim());
  };
  return (
    <div className="animate-pop">
      <input
        autoFocus
        aria-label={label}
        aria-invalid={!!problem}
        aria-describedby={problem ? "folder-name-problem" : undefined}
        value={value}
        maxLength={MAX_FOLDER_NAME + 10}
        placeholder="Folder name"
        onChange={(e) => {
          setValue(e.target.value);
          setProblem(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            save();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          }
        }}
        onBlur={() => {
          if (!value.trim() || value.trim() === initial) onCancel();
        }}
        className="tap h-8 w-full rounded-lg border border-accent-600 bg-white px-2.5 text-sm outline-none ring-2 ring-accent-100"
      />
      {problem ? (
        <p id="folder-name-problem" role="alert" className="mt-1 px-1 text-[11px] text-red-700">
          {problem}
        </p>
      ) : (
        <p className="mt-1 px-1 text-[11px] text-sand-500">Enter to save · Esc to cancel</p>
      )}
    </div>
  );
}

interface Props {
  folders: Folder[];
  counts: Map<string, number>;
  total: number;
  unfiled: number;
  limit: number;
  loaded: boolean;
  scope: Scope;
  /** True while a document row is being dragged, so folders show they take a drop. */
  dragging: boolean;
  onSelect: (scope: Scope) => void;
  onCreate: (name: string) => void;
  onRename: (folder: Folder, name: string) => void;
  onDelete: (folder: Folder) => void;
  onDropDocument: (documentId: string, folderId: string | null) => void;
}

const rowBase =
  "press tap flex h-9 w-full [&_*]:pointer-events-none items-center gap-2.5 rounded-lg px-2 text-left text-[13.5px] text-sand-900";

export function FolderList(props: Props) {
  const { folders, counts, total, unfiled, limit, loaded, scope, dragging } = props;
  const [expanded, setExpanded] = useState(true);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const list = usePresence(expanded);
  const atLimit = folders.length >= limit;

  const isActive = (s: Scope) =>
    s.kind === scope.kind && (s.kind !== "folder" || (scope.kind === "folder" && scope.id === s.id));

  /** Drop handlers for a row that files documents into `folderId` (null: Unfiled). */
  const dropProps = (key: string, folderId: string | null) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DOC_DRAG_TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (dropTarget !== key) setDropTarget(key);
    },
    onDragLeave: () => setDropTarget((t) => (t === key ? null : t)),
    onDrop: (e: React.DragEvent) => {
      const id = e.dataTransfer.getData(DOC_DRAG_TYPE);
      setDropTarget(null);
      if (!id) return;
      e.preventDefault();
      props.onDropDocument(id, folderId);
    },
  });

  const rowClass = (s: Scope, key: string) =>
    `${rowBase} ${
      dropTarget === key
        ? "bg-white ring-2 ring-sand-900"
        : isActive(s)
          ? "bg-white shadow-[0_0_0_1px_var(--color-sand-200)]"
          : dragging
            ? "hover:bg-sand-150 outline-1 outline-dashed outline-sand-300"
            : "hover:bg-sand-150"
    }`;

  return (
    <section aria-label="Folders" className="px-2.5">
      <div className="flex items-center justify-between px-2 pb-1 pt-3">
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          aria-expanded={expanded}
          aria-controls="folder-rows"
          className="press -ml-1 inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-[11.5px] font-medium text-sand-600 hover:text-sand-900"
        >
          <svg
            viewBox="0 0 20 20"
            className="h-3 w-3 transition-transform duration-[var(--motion-base)] ease-[var(--ease-spring)]"
            style={{ transform: expanded ? "rotate(90deg)" : "none" }}
            fill="currentColor"
            aria-hidden
          >
            <path d="M7.2 5.2a1 1 0 0 1 1.4 0l4.1 4.1a1 1 0 0 1 0 1.4l-4.1 4.1a1 1 0 1 1-1.4-1.4L10.6 10 7.2 6.6a1 1 0 0 1 0-1.4Z" />
          </svg>
          Folders
        </button>
        {loaded && (
          <span className="font-mono text-[11px] text-sand-500" aria-label={`${folders.length} of ${limit} folders used`}>
            {folders.length} of {limit} folders
          </span>
        )}
      </div>

      {list.mounted && (
        <div id="folder-rows" data-state={list.state} className={list.state === "closed" ? "fade-leaving" : "animate-fade"}>
          {!loaded ? (
            <div className="space-y-2 px-2 py-1.5" aria-label="Loading folders">
              {["w-24", "w-16", "w-20"].map((w) => (
                <div key={w} className="flex items-center gap-2.5">
                  <Skeleton className="h-2.5 w-2.5" />
                  <Skeleton className={`h-3 ${w}`} />
                </div>
              ))}
            </div>
          ) : (
            <ul className="flex flex-col gap-px">
              <li>
                <button
                  type="button"
                  onClick={() => props.onSelect({ kind: "all" })}
                  aria-current={isActive({ kind: "all" }) ? "true" : undefined}
                  className={rowClass({ kind: "all" }, "all")}
                >
                  <span aria-hidden className="inline-block h-2 w-2 shrink-0 rounded-[3px] border-[1.5px] border-sand-900" />
                  <span className="flex-1 truncate">All documents</span>
                  <span className="font-mono text-[11px] text-sand-500">{total}</span>
                </button>
              </li>
              {folders.map((f) =>
                renaming === f.id ? (
                  <li key={f.id} className="px-0.5 py-0.5">
                    <FolderNameField
                      initial={f.name}
                      folders={folders}
                      exceptId={f.id}
                      label={`New name for ${f.name}`}
                      onCancel={() => setRenaming(null)}
                      onSave={(name) => {
                        setRenaming(null);
                        if (name !== f.name) props.onRename(f, name);
                      }}
                    />
                  </li>
                ) : (
                  <li key={f.id} className="animate-rise group/row relative flex items-center">
                    <button
                      type="button"
                      onClick={() => !f.pending && props.onSelect({ kind: "folder", id: f.id })}
                      aria-current={isActive({ kind: "folder", id: f.id }) ? "true" : undefined}
                      className={`${rowClass({ kind: "folder", id: f.id }, f.id)} pr-9 ${f.pending ? "opacity-60" : ""}`}
                      {...(f.pending ? {} : dropProps(f.id, f.id))}
                    >
                      <FolderDot color={f.color} />
                      <span className="flex-1 truncate" title={f.name}>
                        {f.name}
                      </span>
                      <span className="font-mono text-[11px] text-sand-500">{counts.get(f.id) ?? 0}</span>
                    </button>
                    {!f.pending && (
                      <div className="absolute right-1 opacity-60 transition-opacity duration-[var(--motion-base)] group-hover/row:opacity-100 focus-within:opacity-100 hover:opacity-100 max-md:opacity-100">
                        <MenuButton
                          label={`More actions for ${f.name}`}
                          menuClassName="w-48"
                          triggerClassName="press tap inline-flex h-7 w-7 items-center justify-center rounded-md text-sand-600 hover:bg-sand-200 hover:text-sand-900"
                          trigger={<span aria-hidden>⋯</span>}
                        >
                          {(close) => (
                            <>
                              <MenuItem
                                onSelect={() => {
                                  close();
                                  setRenaming(f.id);
                                }}
                              >
                                Rename
                              </MenuItem>
                              <MenuItem
                                danger
                                onSelect={() => {
                                  close();
                                  props.onDelete(f);
                                }}
                              >
                                Delete folder
                              </MenuItem>
                            </>
                          )}
                        </MenuButton>
                      </div>
                    )}
                  </li>
                ),
              )}
              {folders.length > 0 && (
                <li>
                  <button
                    type="button"
                    onClick={() => props.onSelect({ kind: "unfiled" })}
                    aria-current={isActive({ kind: "unfiled" }) ? "true" : undefined}
                    className={rowClass({ kind: "unfiled" }, "unfiled")}
                    {...dropProps("unfiled", null)}
                  >
                    <span aria-hidden className="inline-block h-2 w-2 shrink-0 rounded-[3px] border-[1.5px] border-dashed border-sand-500" />
                    <span className="flex-1 truncate text-sand-700">Unfiled</span>
                    <span className="font-mono text-[11px] text-sand-500">{unfiled}</span>
                  </button>
                </li>
              )}
              <li className="pt-1">
                {creating ? (
                  <FolderNameField
                    folders={folders}
                    label="New folder name"
                    onCancel={() => setCreating(false)}
                    onSave={(name) => {
                      setCreating(false);
                      props.onCreate(name);
                    }}
                  />
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={atLimit}
                      onClick={() => setCreating(true)}
                      className="press tap flex h-8 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[13px] text-sand-600 hover:bg-sand-150 hover:text-sand-900 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                    >
                      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
                        <path d="M12 5v14M5 12h14" />
                      </svg>
                      New folder
                    </button>
                    {atLimit && (
                      <p className="px-2 pt-0.5 text-[11px] text-sand-600" role="status">
                        You have {limit} folders, the most an account can have. Delete one to make another.
                      </p>
                    )}
                  </>
                )}
              </li>
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
