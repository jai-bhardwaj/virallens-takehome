"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { countLabel, formatBytes, partUnit } from "@/lib/api";
import { reducedMotionNow } from "@/lib/motion";
import { FOLDER_HEX, MONO, sx } from "@/lib/sx";
import type { DocumentInfo, Folder, FolderColor, Scope, Usage } from "@/lib/types";
import { CheckIcon, ChevronRightIcon, FileTypeIcon, FolderGlyph, FolderIcon, MoreIcon, PlusIcon, SidebarIcon, SmallPlusIcon, UpDownIcon, UploadIcon } from "./icons";
import { LogoLoader } from "./LogoLoader";
import { AvatarButton, initialOf, PhoneHeader } from "./PhoneHeader";
import { fileKind, FolderMark, Wordmark } from "./ui";

export const DOC_DRAG_TYPE = "application/x-sourced-document";
export const MAX_FOLDER_NAME = 40;
export const INJECTION_PREFIX = "This document contains text that reads like instructions to an AI";
/** The amber line on a file whose text tries to instruct the AI, and what it means. */
export const INJECTION_BADGE = "Hidden instructions blocked";
export const INJECTION_EXPLAINER =
  "This file contains text that tries to give the AI instructions. Sourced treats it as plain document text and never follows it.";
/** How long a finger rests on a file row before select mode starts (phones). */
export const LONG_PRESS_MS = 450;

const HINT_WIDTH = 248;

/**
 * The "Hidden instructions blocked" line, with its explanation in a small popover. Hover or
 * keyboard focus shows it on desktop; a tap pins it open on touch, and a second tap, a tap
 * elsewhere, Escape or scrolling closes it. The explanation is also the button's description
 * for screen readers, so nothing depends on seeing the popover.
 */
export function InjectionBadge() {
  const btn = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [open, setOpen] = useState<{ kind: "hover" | "pin"; left: number; top: number; up: boolean } | null>(null);
  const show = (kind: "hover" | "pin") => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.min(HINT_WIDTH, window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left - 2, window.innerWidth - width - 8));
    const up = r.bottom + 120 > window.innerHeight;
    setOpen({ kind, left, top: up ? window.innerHeight - r.top + 6 : r.bottom + 6, up });
  };
  const isOpen = !!open;
  useEffect(() => {
    if (!isOpen) return;
    const close = () => setOpen(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      close();
    };
    const onDown = (e: PointerEvent) => {
      if (!btn.current?.contains(e.target as Node)) close();
    };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [isOpen]);
  return (
    <>
      <button
        ref={btn}
        type="button"
        className="btn hintb"
        aria-describedby={id}
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse" && !open) show("hover");
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse" && open?.kind === "hover") setOpen(null);
        }}
        onFocus={() => {
          if (!open) show("hover");
        }}
        onBlur={() => setOpen(null)}
        onClick={(e) => {
          // Not a tap on the row: in select mode that would select the file.
          e.stopPropagation();
          if (open?.kind === "pin") setOpen(null);
          else show("pin");
        }}
        onTouchStart={(e) => e.stopPropagation()}
      >
        <span aria-hidden style={sx("width: 5px; height: 5px; flex: none; border-radius: 5px; background: var(--c-d99a1e)")} />
        <span className="ell">{INJECTION_BADGE}</span>
      </button>
      <span id={id} className="srOnly">
        {INJECTION_EXPLAINER}
      </span>
      {/* In a layer of its own on the page, so the sidebar and the row (which clip what overflows them,
          and whose entry animation makes them the box a fixed element is placed in) can't cut it off. */}
      {open &&
        createPortal(
          <div
            aria-hidden
            className="hintpop"
            style={{ left: open.left, width: `min(${HINT_WIDTH}px, calc(100vw - 16px))`, ...(open.up ? { bottom: open.top } : { top: open.top }) }}
          >
            {INJECTION_EXPLAINER}
          </div>,
          document.body,
        )}
    </>
  );
}

export interface UploadItem {
  id: string;
  name: string;
  stage: "queued" | "sending" | "reading" | "indexing" | "done" | "error";
  progress: number;
  message: string;
  /** Set for a new version of an existing document: the row of that document shows the progress. */
  targetId?: string;
  /** The document it became, once done. */
  documentId?: string;
}

export interface FolderSuggestionView {
  name: string;
  reason: string;
  folderId: string | null;
  color: FolderColor | null;
}

/** A multi-file upload, as the prototype's queue panel shows it. */
export interface BatchView {
  total: number;
  done: number;
  failed: number;
  /** Files left out because the account would pass its document limit. */
  skipped: number;
  limit: number;
  finished: boolean;
  /** Ready files with a folder suggestion, for "File N by suggestion". */
  pendingSuggestions: number;
}

/** The colour a new folder gets: the prototype's colours for Legal, Finance and People, otherwise the least used. */
export function colorFor(name: string, folders: Folder[]): FolderColor {
  const fixed: Record<string, FolderColor> = { legal: "blue", finance: "sage", people: "tan" };
  const want = fixed[name.toLowerCase()];
  if (want && !folders.some((f) => f.color === want)) return want;
  const all: FolderColor[] = ["blue", "sage", "tan", "clay", "teal", "ochre", "rose", "stone"];
  let best = all[0];
  let fewest = Infinity;
  for (const c of all) {
    const n = folders.filter((f) => f.color === c).length;
    if (n < fewest) {
      best = c;
      fewest = n;
    }
  }
  return best;
}

/** Same rules as the server: trimmed, 1 to 40 characters, not "All documents", unique ignoring case. Null when fine. */
export function folderNameProblem(raw: string, folders: Folder[], exceptId?: string): string | null {
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name) return "Give the folder a name.";
  if ([...name].length > MAX_FOLDER_NAME) return `Up to ${MAX_FOLDER_NAME} characters.`;
  const key = name.toLowerCase();
  if (key === "all documents" || key === "unfiled") return "That name is already a row here.";
  if (folders.some((f) => f.id !== exceptId && f.name.toLowerCase() === key)) return `You already have "${name}".`;
  return null;
}

const INPUT = "width: 100%; height: 32px; border: 1px solid var(--c-e7e4de); background: var(--c-ffffff); border-radius: 9px; padding: 0 10px; font: inherit; font-size: 13px; color: var(--c-1d1c1a); outline: none";

/** Inline name field: Enter saves, Escape cancels, leaving an untouched field cancels. */
export function FolderNameField({
  initial = "",
  folders,
  exceptId,
  label,
  onSave,
  onCancel,
}: {
  initial?: string;
  folders: Folder[];
  exceptId?: string;
  label: string;
  onSave: (name: string) => void;
  onCancel: () => void;
}) {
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
    <div className="rise" style={sx("padding: 2px 0 4px")}>
      <input
        autoFocus
        className="fname"
        enterKeyHint="done"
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
        style={{ ...sx(INPUT), borderColor: "var(--c-17695a)", boxShadow: "0 0 0 3px var(--c-eaf3ef)" }}
      />
      <p id="folder-name-problem" className="fhint" role={problem ? "alert" : undefined} style={{ margin: "4px 2px 0", color: problem ? "var(--c-a1402e)" : "var(--c-6e6a64)" }}>
        {problem ?? (
          <>
            <span className="wide">Enter to save · Esc to cancel</span>
            <span className="pinline">Return to save</span>
          </>
        )}
      </p>
    </div>
  );
}

const FOLDER_ROW = "height: 34px; border: 0; border-radius: 9px; display: flex; align-items: center; gap: 10px; padding: 0 8px; font-size: 13.5px; color: var(--c-1d1c1a); text-align: left";

/** One meter in the prototype's usage style: a label, a mono figure and a 3 px bar. */
export function Meter({ label, value, fraction, title }: { label: string; value: string; fraction: number; title?: string }) {
  const f = Math.max(0, Math.min(1, fraction));
  return (
    <div title={title}>
      <div style={sx("display: flex; justify-content: space-between; font-size: 11.5px; color: var(--c-6e6a64)")}>
        <span>{label}</span>
        <span style={{ fontFamily: MONO }}>{value}</span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(f * 100)}
        style={sx("margin-top: 5px; height: 3px; background: var(--c-e7e4de); border-radius: 3px; overflow: hidden")}
      >
        <div className={`qbar${f >= 1 ? " full" : f >= 0.9 ? " warn" : ""}`} style={{ transform: `scaleX(${f})` }} />
      </div>
    </div>
  );
}

const pct = (used: number, limit: number) => `${Math.min(100, Math.round((used / Math.max(1, limit)) * 100))}%`;

/**
 * The footer meter, as the prototype: documents used. Storage, questions today and AI credits join it
 * only once they are 80% used, so the footer stays one line until a limit is near.
 */
function UsageMeters({ usage }: { usage: Usage }) {
  const { documents: docs, storageBytes: bytes, questionsToday: q, credits } = usage;
  const resetsAt = new Date(q.resetsAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const creditsReset = new Date(credits.resetsAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const creditsUsed = credits.left === null ? 0 : Math.max(0, credits.allowance - credits.left);
  const creditsOut = credits.left !== null && credits.left < credits.perQuestion;
  const near = (used: number, limit: number) => used / Math.max(1, limit) >= 0.8;
  return (
    <div style={sx("padding: 10px 8px 12px; display: flex; flex-direction: column; gap: 9px")}>
      <Meter
        label={`${docs.used} of ${docs.limit} documents`}
        value={pct(docs.used, docs.limit)}
        fraction={docs.used / docs.limit}
        title={`${formatBytes(bytes.used)} of ${formatBytes(bytes.limit)} storage used`}
      />
      {near(bytes.used, bytes.limit) && (
        <Meter label={`${formatBytes(bytes.used)} of ${formatBytes(bytes.limit)} storage`} value={pct(bytes.used, bytes.limit)} fraction={bytes.used / bytes.limit} />
      )}
      {near(q.used, q.limit) && <Meter label={`${q.used} of ${q.limit} questions today`} value={pct(q.used, q.limit)} fraction={q.used / q.limit} title={`Resets at ${resetsAt}`} />}
      {!credits.unlimited && credits.left !== null && (creditsOut || near(creditsUsed, credits.allowance)) && (
        <Meter
          label={`${creditsUsed} of ${credits.allowance} AI credits this ${credits.period}`}
          value={pct(creditsUsed, credits.allowance)}
          fraction={creditsOut ? 1 : creditsUsed / credits.allowance}
          title={`${credits.left} left · resets on ${creditsReset}`}
        />
      )}
    </div>
  );
}

/** The prototype's queue panel for a multi-file upload. */
export function BatchPanel({ batch, onFile, onDismiss }: { batch: BatchView; onFile: () => void; onDismiss: () => void }) {
  const fin = batch.finished;
  const title = fin ? `${batch.done} of ${batch.total} ready` : `Uploading ${batch.total} files`;
  const count = fin ? (batch.failed ? `${batch.failed} failed` : "All done") : `${batch.done + batch.failed} of ${batch.total}`;
  const sub = fin
    ? batch.skipped
      ? `${batch.skipped} not uploaded: the limit is ${batch.limit} documents.`
      : ""
    : `4 at a time · each file is read, indexed and checked${batch.failed ? ` · ${batch.failed} failed` : ""}`;
  return (
    <div className="rise batchp" role="status" aria-live="polite" style={sx("margin: 2px 10px 8px; padding: 10px; border: 1px solid var(--c-e7e4de); background: var(--c-ffffff); border-radius: 12px")}>
      <div style={sx("display: flex; justify-content: space-between; align-items: baseline; gap: 8px; font-size: 12.5px")}>
        <span style={sx("font-weight: 500")}>{title}</span>
        <span style={{ font: `500 11px ${MONO}`, color: "var(--c-6e6a64)" }}>{count}</span>
      </div>
      {!fin && (
        <div style={sx("margin-top: 8px; height: 3px; background: var(--c-efece6); border-radius: 3px; overflow: hidden")}>
          <div className="qbar" style={{ transform: `scaleX(${(batch.done + batch.failed) / Math.max(1, batch.total)})` }} />
        </div>
      )}
      {sub && <div style={sx("margin-top: 7px; font-size: 11.5px; color: var(--c-6e6a64)")}>{sub}</div>}
      {fin && (
        <div style={sx("margin-top: 9px; display: flex; gap: 6px; flex-wrap: wrap")}>
          {batch.pendingSuggestions > 0 && (
            <button
              type="button"
              className="btn tap"
              onClick={onFile}
              style={sx("height: 30px; border: 0; background: var(--c-1d1c1a); color: var(--c-faf9f6); border-radius: 8px; padding: 0 10px; font-size: 12px; font-weight: 500")}
            >
              File {batch.pendingSuggestions} by suggestion
            </button>
          )}
          <button
            type="button"
            className="btn tap"
            onClick={onDismiss}
            style={sx("height: 30px; border: 1px solid var(--c-e7e4de); background: var(--c-ffffff); color: var(--c-4a4743); border-radius: 8px; padding: 0 10px; font-size: 12px")}
          >
            Done
          </button>
        </div>
      )}
    </div>
  );
}

export interface FileRowProps {
  name: string;
  kind: string;
  folder?: { name: string; color: FolderColor };
  status: "ready" | "sending" | "reading" | "failed";
  /** 0 to 100 while uploading. */
  pct: number;
  /** "v2 · 3 pages · 3 KB" when ready. */
  meta: string;
  failReason?: string;
  injection?: string;
  otherWarnings?: string[];
  suggestion?: { name: string; color: FolderColor; reason: string };
  selected?: boolean;
  leaving?: boolean;
  menuOpen?: boolean;
  isPhone?: boolean;
  onChat?: () => void;
  onAccept?: () => void;
  onMenu?: (rect: DOMRect) => void;
  onRemove?: () => void;
  onDragStart?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
  onLongPress?: () => void;
  /** Select mode: the row shows a checkbox and a tap on it toggles the file. */
  selectMode?: boolean;
  checked?: boolean;
  /** Toggle this file; `range` when Shift was held (select from the last toggled file to this one). */
  onToggle?: (range: boolean) => void;
}

/** One file in the sidebar, as the prototype draws it: badge, name, meta, then any progress, failure, warning or suggestion. */
export function FileRow(p: FileRowProps) {
  const lp = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The click that ends a long press would otherwise toggle the row it just selected.
  const pressed = useRef(false);
  const shift = useRef(false);
  const ready = p.status === "ready";
  const busy = p.status === "sending" || p.status === "reading";
  const selectable = ready && !!p.selectMode && !!p.onToggle;
  const meta =
    p.status === "failed" ? "Not uploaded" : p.status === "sending" ? `Uploading · ${Math.round(p.pct)}%` : p.status === "reading" ? "Reading and indexing" : p.meta;
  const cancelPress = () => clearTimeout(lp.current);
  return (
    <div className={`row${p.leaving ? " leaving" : ""}`} style={sx("overflow: hidden")}>
      <div
        className={`rise rowcard${p.selected && !p.selectMode ? " docsel" : ""}${selectable ? " selrow" : ""}${selectable && p.checked ? " on" : ""}`}
        // Not on phones: a touch drag would fight the long press that selects, and there is nowhere to drop.
        draggable={ready && !p.selectMode && !p.isPhone && !!p.onDragStart}
        // No title tooltip here: the browser's tooltip would sit over the row's own popovers (the
        // "Hidden instructions blocked" note). The Files header says "Drag to a folder" instead.
        onDragStart={p.onDragStart}
        onDragEnd={p.onDragEnd}
        onClick={(e) => {
          if (pressed.current) {
            pressed.current = false;
            return;
          }
          if (selectable) p.onToggle?.(e.shiftKey);
        }}
        onTouchStart={() => {
          pressed.current = false;
          if (!ready || p.selectMode || !p.onLongPress) return;
          cancelPress();
          lp.current = setTimeout(() => {
            pressed.current = true;
            if (navigator.vibrate) navigator.vibrate(8);
            p.onLongPress?.();
          }, LONG_PRESS_MS);
        }}
        onTouchEnd={(e) => {
          cancelPress();
          // No click after a long press: the row was just selected.
          if (pressed.current && e.cancelable) e.preventDefault();
        }}
        onTouchMove={cancelPress}
        onTouchCancel={cancelPress}
        onContextMenu={(e) => {
          if (p.isPhone && ready && p.onLongPress) e.preventDefault();
        }}
        style={sx(
          `cursor: ${selectable ? "pointer" : ready && p.onDragStart && !p.isPhone ? "grab" : "default"}; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none`,
        )}
      >
        {selectable && (
          <label
            className="selhit"
            onPointerDown={(e) => {
              shift.current = e.shiftKey;
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <input
              type="checkbox"
              className="srOnly"
              checked={!!p.checked}
              aria-label={`Select ${p.name}`}
              onChange={(e) => {
                const range = (e.nativeEvent as MouseEvent).shiftKey === true || shift.current;
                shift.current = false;
                p.onToggle?.(range);
              }}
            />
            <span className="selbox" aria-hidden>
              {p.checked && <CheckIcon size={11} />}
            </span>
          </label>
        )}
        <FileTypeIcon kind={p.kind} size={p.isPhone ? 36 : 32} />
        <div style={sx("min-width: 0; flex: 1")}>
          {ready && p.onChat && !p.selectMode ? (
            <button
              type="button"
              className="ell rowname rowmain"
              onClick={p.onChat}
              title={`${p.name} · chat with this file`}
              style={sx("display: block; width: 100%; border: 0; background: none; padding: 0; text-align: left")}
            >
              {p.name}
            </button>
          ) : (
            <div className="ell rowname" title={p.name}>
              {p.name}
            </div>
          )}
          <div className={`ell rowmeta${p.status === "failed" ? " bad" : ""}`}>
            {p.folder && (
              <>
                <FolderMark color={p.folder.color} size={6} />
                <span>{p.folder.name}</span>
                <span aria-hidden>·</span>
              </>
            )}
            <span className="ell">{meta}</span>
          </div>
          {busy && (
            <div style={sx("margin-top: 7px; height: 2px; background: var(--c-e7e4de); border-radius: 2px; overflow: hidden")}>
              <div className="bar" style={{ transform: `scaleX(${p.status === "reading" ? 1 : Math.min(1, Math.max(0, p.pct / 100))})` }} />
            </div>
          )}
          {p.status === "failed" && (
            <div style={sx("margin-top: 5px; display: flex; flex-direction: column; align-items: flex-start; gap: 6px; font-size: 11.5px; color: var(--c-a1402e)")}>
              <span style={sx("line-height: 1.4; overflow-wrap: anywhere")}>
                {p.failReason}
              </span>
              {p.onRemove && (
                <button
                  type="button"
                  className="btn"
                  onClick={p.onRemove}
                  style={sx("height: 24px; border: 1px solid var(--c-e7e4de); background: var(--c-ffffff); border-radius: 7px; padding: 0 8px; font-size: 11.5px; color: var(--c-4a4743); flex: none")}
                >
                  Remove
                </button>
              )}
            </div>
          )}
          {ready && p.injection && (
            <div style={sx("margin-top: 1px; display: flex; min-width: 0")}>
              <InjectionBadge />
            </div>
          )}
          {ready &&
            p.otherWarnings?.map((w) => (
              <div key={w} style={sx("margin-top: 5px; font-size: 11.5px; color: var(--c-8a5a0b); display: flex; gap: 6px; align-items: flex-start")}>
                <span style={sx("width: 5px; height: 5px; flex: none; border-radius: 5px; background: var(--c-d99a1e); margin-top: 6px")} />
                <span style={sx("line-height: 1.4; overflow-wrap: anywhere")}>{w}</span>
              </div>
            ))}
          {ready && p.suggestion && !p.selectMode && (
            <div className="sug" style={sx("margin-top: 7px; display: flex; align-items: center; min-width: 0")}>
              <button
                type="button"
                className="btn sgbtn"
                onClick={p.onAccept}
                title={`Move to ${p.suggestion.name}. Suggested because ${p.suggestion.reason}.`}
                aria-label={`Move to suggested folder ${p.suggestion.name}`}
                style={sx("border-radius: 8px; padding: 0 9px 0 7px; border-style: dashed; gap: 6px")}
              >
                <SmallPlusIcon />
                <span style={sx("color: var(--c-6e6a64)")}>File in</span>
                <FolderMark color={p.suggestion.color} size={7} />
                <span>{p.suggestion.name}</span>
              </button>
            </div>
          )}
        </div>
        {p.status === "reading" && (
          <span title={meta} style={sx("width: 26px; height: 26px; flex: none; display: inline-flex; align-items: center; justify-content: center")}>
            <LogoLoader size={16} />
          </span>
        )}
        {ready && p.onMenu && !p.selectMode && (
          <button
            type="button"
            className="btn more tap"
            onClick={(e) => p.onMenu?.(e.currentTarget.getBoundingClientRect())}
            aria-label={`More actions for ${p.name}`}
            aria-haspopup="menu"
            aria-expanded={!!p.menuOpen}
            style={sx(
              "width: 26px; height: 26px; flex: none; border: 0; background: transparent; border-radius: 7px; color: var(--c-4a4743); display: inline-flex; align-items: center; justify-content: center",
            )}
          >
            <MoreIcon />
          </button>
        )}
      </div>
    </div>
  );
}

export interface SidebarProps {
  open: boolean;
  isPhone: boolean;
  email: string;
  documents: DocumentInfo[];
  folders: Folder[];
  folderLimit: number;
  scope: Scope;
  uploads: UploadItem[];
  suggestions: Map<string, FolderSuggestionView>;
  leaving: Set<string>;
  usage: Usage | null;
  batch: BatchView | null;
  /** The document whose menu is open, for aria-expanded. */
  menuFor: string | null;
  /** The folder whose menu is open. */
  folderMenuFor: string | null;
  /** The account menu is open (the row stays highlighted). */
  accountOpen: boolean;
  /** Show the new-folder field (also opened by the row). */
  creatingFolder?: boolean;
  onCreatingFolder?: (on: boolean) => void;
  renamingFolder?: string | null;
  onRenamingFolder?: (id: string | null) => void;
  onToggleSide: () => void;
  onPickFile: () => void;
  onPickFolder: () => void;
  onScope: (scope: Scope) => void;
  onFileMenu: (doc: DocumentInfo, rect: DOMRect) => void;
  onFolderMenu: (folder: Folder, rect: DOMRect) => void;
  onAccountMenu: (rect: DOMRect) => void;
  onAccept: (doc: DocumentInfo, s: FolderSuggestionView) => void;
  onMove: (documentId: string, folderId: string) => void;
  /** Select mode: several files picked at once for Move or Delete. */
  selecting: boolean;
  selectedIds: Set<string>;
  /** Starts select mode, with this file already selected when given (a long press). */
  onSelectStart: (documentId?: string) => void;
  onSelectionChange: (ids: Set<string>) => void;
  onSelectEnd: () => void;
  onMoveSelected: (ids: string[]) => void;
  onDeleteSelected: (ids: string[]) => void;
  onRemoveUpload: (id: string) => void;
  onFileAll: () => void;
  onDismissBatch: () => void;
  onCreateFolder: (name: string) => void;
  onRenameFolder: (folder: Folder, name: string) => void;
  onDropFiles: (files: FileList) => void;
  /** Phones: the add button (bottom right) opens the add sheet (Upload files, Upload a folder, New folder). */
  onAddMenu?: (rect: DOMRect) => void;
  addOpen?: boolean;
  onLoadSamples?: () => void;
}

const PAGE = 40;

/** "Dec 12": the date on a phone file row's second line. */
const shortDate = (iso: string) => {
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? "" : t.toLocaleDateString([], { month: "short", day: "numeric" });
};

/** Three file icons fanned out: the empty Files tab's picture, drawn from the file-type icons. */
function FilesArt() {
  return (
    <span className="fart" aria-hidden>
      <span style={{ transform: "translate(-22px, 6px) rotate(-10deg)" }}>
        <FileTypeIcon kind="DOC" size={48} />
      </span>
      <span style={{ transform: "translate(22px, 6px) rotate(10deg)" }}>
        <FileTypeIcon kind="XLS" size={48} />
      </span>
      <span>
        <FileTypeIcon kind="PDF" size={52} />
      </span>
    </span>
  );
}

/** The phone empty state: a picture, one heading, one line, Upload files and (for a new account) the samples. */
function EmptyFiles({ folder, onUpload, onSamples }: { folder?: Folder; onUpload: () => void; onSamples?: () => void }) {
  return (
    <div className="pempty rise">
      {folder ? (
        <span className="fart" aria-hidden>
          <FolderGlyph color={FOLDER_HEX[folder.color]} size={64} />
        </span>
      ) : (
        <FilesArt />
      )}
      <h2 className="pempty-h">{folder ? `${folder.name} is empty` : "No documents yet"}</h2>
      <p className="pempty-p">{folder ? "Upload files here, or move files in from All documents." : "Add files, then ask. Every answer quotes its source."}</p>
      <button type="button" className="btn pbtn" onClick={onUpload}>
        <UploadIcon size={18} />
        Upload files
      </button>
      {onSamples && (
        <button type="button" className="btn ptextbtn" onClick={onSamples}>
          Try sample documents
        </button>
      )}
    </div>
  );
}

/**
 * The left "Files" panel (NotebookLM style): logo, Files and its count, Upload and Upload a folder,
 * folders, the file list, the usage meter and the account row. On desktop it collapses to nothing; on
 * phones it is the whole Files tab.
 */
export function Sidebar(p: SidebarProps) {
  const { documents, folders, scope, uploads, isPhone } = p;
  const [search, setSearch] = useState("");
  const [showN, setShowN] = useState(PAGE);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [filesOver, setFilesOver] = useState(false);
  const dragId = useRef<string | null>(null);
  // The file a Shift-click range starts from: the last one toggled.
  const anchor = useRef<string | null>(null);
  const allBox = useRef<HTMLInputElement>(null);
  const [creatingLocal, setCreatingLocal] = useState(false);
  const creating = p.creatingFolder ?? creatingLocal;
  const setCreating = p.onCreatingFolder ?? setCreatingLocal;

  const folderById = new Map(folders.map((f) => [f.id, f]));
  const scopeFolder = scope.kind === "folder" ? folderById.get(scope.id) : undefined;
  const term = search.trim().toLowerCase();
  // New uploads (not new versions) show as their own rows until their document arrives in the list.
  const versionUploads = new Map(uploads.filter((u) => u.targetId && u.stage !== "done" && u.stage !== "error").map((u) => [u.targetId!, u]));
  const pending = uploads.filter(
    (u) => !u.targetId && u.stage !== "queued" && !(u.stage === "done" && (!u.documentId || documents.some((d) => d.id === u.documentId))),
  );
  const listed = documents.filter((d) => scope.kind !== "folder" || d.folderId === scope.id);
  const filteredDocs = listed.filter((d) => !term || d.name.toLowerCase().includes(term));
  const filteredUploads = pending.filter((u) => !term || u.name.toLowerCase().includes(term));
  const total = filteredDocs.length + filteredUploads.length;
  const shownUploads = filteredUploads.slice(0, showN);
  const shownDocs = filteredDocs.slice(0, Math.max(0, showN - shownUploads.length));
  const fileCount = documents.length + pending.length;
  const listTitle = (scopeFolder ? `Files in ${scopeFolder.name}` : "Files") + (total > 8 ? ` · ${total}` : "");
  // Inside a folder the title is longer and there is nowhere new to drag to, so the desktop hint waits for All documents.
  const dragHint = fileCount && !isPhone ? (scopeFolder ? "" : "Drag to a folder") : fileCount ? "Hold to select" : "";
  // Only files on screen count as selected (not those behind "Show more"), so Select all,
  // Move and Delete never act on files out of sight.
  const { selecting } = p;
  // A file whose new version is still uploading has no checkbox, so it is never part of a selection.
  const inView = shownDocs.filter((d) => !p.leaving.has(d.id) && !versionUploads.has(d.id));
  const picked = selecting ? inView.filter((d) => p.selectedIds.has(d.id)) : [];
  const allPicked = inView.length > 0 && picked.length === inView.length;
  const somePicked = picked.length > 0 && !allPicked;
  useEffect(() => {
    if (allBox.current) allBox.current.indeterminate = somePicked;
  }, [somePicked, selecting]);
  const toggle = (id: string, range: boolean) => {
    const next = new Set(p.selectedIds);
    const order = inView.map((d) => d.id);
    const from = anchor.current ? order.indexOf(anchor.current) : -1;
    const to = order.indexOf(id);
    if (range && from >= 0 && to >= 0) {
      for (const x of order.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(x);
    } else if (next.has(id)) next.delete(id);
    else next.add(id);
    anchor.current = id;
    p.onSelectionChange(next);
  };
  const toggleAll = () => {
    const next = new Set(p.selectedIds);
    for (const d of inView) {
      if (allPicked) next.delete(d.id);
      else next.add(d.id);
    }
    anchor.current = null;
    p.onSelectionChange(next);
  };
  const n = picked.length;
  const docsWord = (k: number) => `${k} document${k === 1 ? "" : "s"}`;
  const counts = new Map<string, number>();
  for (const d of documents) if (d.folderId) counts.set(d.folderId, (counts.get(d.folderId) ?? 0) + 1);
  const atLimit = folders.length >= p.folderLimit;
  const selected = (s: Scope) => s.kind === scope.kind && (s.kind === "all" || (scope.kind !== "all" && scope.id === s.id));

  const folderRow = (f: { id: string; name: string; color?: FolderColor; pending?: boolean; folder?: Folder }) => {
    const s: Scope = f.id === "all" ? { kind: "all" } : { kind: "folder", id: f.id };
    const sel = selected(s);
    const count = f.id === "all" ? documents.length : (counts.get(f.id) ?? 0);
    if (f.folder && p.renamingFolder === f.id) {
      return (
        <FolderNameField
          key={f.id}
          initial={f.name}
          folders={folders}
          exceptId={f.id}
          label={`New name for ${f.name}`}
          onCancel={() => p.onRenamingFolder?.(null)}
          onSave={(name) => {
            p.onRenamingFolder?.(null);
            if (name !== f.name && f.folder) p.onRenameFolder(f.folder, name);
          }}
        />
      );
    }
    return (
      <div key={f.id} style={sx("position: relative; display: flex")}>
        <button
          type="button"
          className={`btn fold${sel ? " sel" : ""}${dropOn === f.id ? " drop" : ""}`}
          aria-current={sel ? "true" : undefined}
          disabled={f.pending}
          onClick={() => p.onScope(s)}
          onDragOver={(e) => {
            if (f.id === "all" || f.pending || !e.dataTransfer.types.includes(DOC_DRAG_TYPE)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            if (dropOn !== f.id) setDropOn(f.id);
          }}
          onDragLeave={() => setDropOn(null)}
          onDrop={(e) => {
            e.preventDefault();
            setDropOn(null);
            const id = e.dataTransfer.getData(DOC_DRAG_TYPE) || dragId.current;
            if (f.id !== "all" && id) p.onMove(id, f.id);
          }}
          style={{ ...sx(FOLDER_ROW), flex: 1, minWidth: 0, opacity: f.pending ? 0.6 : 1, paddingRight: f.folder && sel ? 34 : 8 }}
        >
          <FolderMark color={f.color} />
          <span className="ell" style={sx("flex: 1")}>
            {f.name}
          </span>
          <span style={{ font: `500 11px ${MONO}`, color: "var(--c-6e6a64)" }}>{count}</span>
        </button>
        {f.folder && sel && !f.pending && (
          <button
            type="button"
            className="btn"
            aria-label={`More actions for ${f.name}`}
            data-inset
            aria-haspopup="menu"
            aria-expanded={p.folderMenuFor === f.id}
            onClick={(e) => f.folder && p.onFolderMenu(f.folder, e.currentTarget.getBoundingClientRect())}
            style={sx(
              "position: absolute; right: 4px; top: 5px; width: 24px; height: 24px; border: 0; background: transparent; border-radius: 7px; color: var(--c-4a4743); display: inline-flex; align-items: center; justify-content: center",
            )}
          >
            <MoreIcon />
          </button>
        )}
      </div>
    );
  };

  const selectionBar = (
    <div className="rise selbar" role="toolbar" aria-label="Selected files">
      <div style={sx("display: flex; align-items: center; justify-content: space-between; gap: 8px")}>
        <span role="status" aria-live="polite" className="ell" style={sx("font-size: 13px; font-weight: 600; color: var(--c-1d1c1a); padding-left: 2px")}>
          {n === 0 ? "Select files" : `${n} selected`}
        </span>
        <button type="button" className="btn selcancel" onClick={p.onSelectEnd}>
          Cancel
        </button>
      </div>
      <div style={sx("margin-top: 8px; display: flex; gap: 6px")}>
        <button
          type="button"
          className="btn selact"
          disabled={n === 0}
          aria-label={n ? `Move ${docsWord(n)} to a folder` : "Move to folder"}
          onClick={() => p.onMoveSelected(picked.map((d) => d.id))}
          style={sx("flex: 1; border: 0; background: var(--c-1d1c1a); color: var(--c-faf9f6); gap: 7px")}
        >
          <FolderIcon size={14} />
          Move to folder
        </button>
        <button
          type="button"
          className="btn selact"
          disabled={n === 0}
          aria-label={n ? `Delete ${docsWord(n)}` : "Delete"}
          onClick={() => p.onDeleteSelected(picked.map((d) => d.id))}
          style={sx("flex: none; border: 1px solid var(--c-e7e4de); background: var(--c-ffffff); color: var(--c-b42318)")}
        >
          Delete
        </button>
      </div>
      </div>
  );

  const filesHead = useRef<HTMLDivElement>(null);
  // Phones: going into a folder slides the list in from the right, and back slides it in from the left.
  const viewKey = isPhone ? (scopeFolder?.id ?? "root") : "desktop";
  const [seenView, setSeenView] = useState(viewKey);
  const [viewDir, setViewDir] = useState<"" | "fwd" | "back">("");
  // The list has scrolled under the header (a hairline shows).
  const [lined, setLined] = useState(false);
  if (viewKey !== seenView) {
    setSeenView(viewKey);
    setLined(false);
    // Switching between the desktop and phone layouts is not a move between folders.
    setViewDir(seenView === "desktop" || viewKey === "desktop" ? "" : viewKey === "root" ? "back" : "fwd");
  }
  // An empty list shows the empty state, which has its own Upload button, so the add button waits.
  const listEmpty = total === 0 && !term;
  const showFab = isPhone && !selecting && !listEmpty && !!p.onAddMenu;
  const docsCount = (k: number) => `${k} document${k === 1 ? "" : "s"}`;
  // Rows still on their way in (not failed ones), counted apart from the documents.
  const uploading = filteredUploads.filter((u) => u.stage !== "error" && u.stage !== "done").length;

  const searchBox = fileCount > 8 && (
    <div className="psearch">
      <label style={sx("display: block")}>
        <span className="srOnly">Search files</span>
        <input
          type="search"
          className="sbox"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setShowN(PAGE);
          }}
          placeholder="Search files"
        />
      </label>
    </div>
  );

  const fileRows = (
    <div className="flist stgl" style={{ ["--b" as string]: isPhone ? 4 : 7 }}>
      {total === 0 && !(isPhone && listEmpty) && (
        <p className="fnone">
          {fileCount === 0
            ? "Nothing yet. Files you upload are private to your account."
            : term
              ? `No file names match "${search.trim()}".`
              : "No documents in this folder yet. Drag one here, or use Move."}
        </p>
      )}
      {shownUploads.map((u) => (
        <FileRow
          key={u.id}
          name={u.name}
          kind={fileKind(u.name)}
          status={u.stage === "error" ? "failed" : u.stage === "sending" ? "sending" : u.stage === "done" ? "ready" : "reading"}
          pct={u.progress * 100}
          meta={u.message}
          failReason={u.message}
          isPhone={isPhone}
          onRemove={() => p.onRemoveUpload(u.id)}
        />
      ))}
      {shownDocs.map((d) => {
        const folder = d.folderId ? folderById.get(d.folderId) : undefined;
        const s = !d.folderId ? p.suggestions.get(d.id) : undefined;
        const sColor = s ? (s.color ?? folders.find((f) => f.name.toLowerCase() === s.name.toLowerCase())?.color ?? colorFor(s.name, folders)) : undefined;
        const injection = d.warnings.find((w) => w.startsWith(INJECTION_PREFIX));
        const v = versionUploads.get(d.id);
        const parts = `${countLabel(d.pages, partUnit(d.name))} · ${formatBytes(d.sizeBytes)}`;
        return (
          <FileRow
            key={d.id}
            name={d.name}
            kind={fileKind(d.name)}
            // Inside a folder on a phone, every row would repeat the folder's name.
            folder={folder && !(isPhone && scopeFolder) ? { name: folder.name, color: folder.color } : undefined}
            status={v ? (v.stage === "sending" || v.stage === "queued" ? "sending" : "reading") : "ready"}
            pct={v ? v.progress * 100 : 100}
            meta={isPhone ? [d.currentVersion > 1 ? `v${d.currentVersion}` : "", parts, shortDate(d.updatedAt)].filter(Boolean).join(" · ") : `v${d.currentVersion} · ${parts}`}
            injection={injection}
            otherWarnings={d.warnings.filter((w) => w !== injection)}
            suggestion={s && sColor ? { name: s.name, color: sColor, reason: s.reason } : undefined}
            selected={scope.kind === "doc" && scope.id === d.id}
            leaving={p.leaving.has(d.id)}
            menuOpen={p.menuFor === d.id}
            isPhone={isPhone}
            onChat={() => p.onScope({ kind: "doc", id: d.id })}
            onAccept={s ? () => p.onAccept(d, s) : undefined}
            onMenu={(rect) => p.onFileMenu(d, rect)}
            onDragStart={(e) => {
              dragId.current = d.id;
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData(DOC_DRAG_TYPE, d.id);
              e.dataTransfer.setData("text/plain", d.name);
            }}
            onDragEnd={() => {
              dragId.current = null;
              setDropOn(null);
            }}
            onLongPress={() => {
              anchor.current = d.id;
              p.onSelectStart(d.id);
            }}
            selectMode={selecting}
            checked={selecting && p.selectedIds.has(d.id)}
            onToggle={(range) => toggle(d.id, range)}
          />
        );
      })}
      {total > showN && (
        <button
          type="button"
          className="btn fmore"
          onClick={() => setShowN((n) => n + PAGE)}
          style={sx("margin: 6px 8px 0; height: 30px; border: 1px solid var(--c-e7e4de); background: var(--c-ffffff); border-radius: 8px; padding: 0 10px; font-size: 12px; color: var(--c-4a4743)")}
        >
          Show {Math.min(PAGE, total - showN)} more of {total}
        </button>
      )}
    </div>
  );

  const selectHeader = (label: string) => (
    <div className="fsel" style={sx("padding: 10px 10px 2px 10px; display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 11.5px; font-weight: 500; color: var(--c-6e6a64)")}>
      <label className="selall" title={allPicked ? "Clear the selection in this view" : "Select every file in this view"}>
        <span className="selhit">
          <input ref={allBox} type="checkbox" className="srOnly" checked={allPicked} disabled={inView.length === 0} onChange={toggleAll} />
          <span className="selbox" aria-hidden>
            {allPicked ? <CheckIcon size={11} /> : somePicked ? <span style={sx("width: 8px; height: 2px; border-radius: 2px; background: var(--c-ffffff)")} /> : null}
          </span>
        </span>
        <span style={sx("color: var(--c-1d1c1a)")}>Select all</span>
      </label>
      <span className="ell" style={sx("padding-right: 8px")}>
        {label}
      </span>
    </div>
  );

  const selectButton = filteredDocs.length > 0 && (
    <button
      type="button"
      className="btn hdbtn"
      aria-label="Select files"
      onClick={() => {
        anchor.current = null;
        p.onSelectStart();
      }}
    >
      Select
    </button>
  );

  /** Phones: a folder as a list row (its colour dot, as on desktop, then name, count, chevron); All documents first, with the outline square. */
  const phoneFolderRow = (f: { id: string; name: string; color?: FolderColor; pending?: boolean }) => {
    const all = f.id === "all";
    const count = all ? documents.length : (counts.get(f.id) ?? 0);
    return (
      <button
        key={f.id}
        type="button"
        className="btn fold prow"
        disabled={f.pending}
        aria-label={`${f.name}, ${docsCount(count)}`}
        onClick={() => {
          if (!all) p.onScope({ kind: "folder", id: f.id });
          // All documents is the list right below: a tap brings it into view.
          else filesHead.current?.scrollIntoView({ behavior: reducedMotionNow() ? "auto" : "smooth", block: "start" });
        }}
      >
        <span className="prow-ic">
          <FolderMark color={all ? undefined : (f.color ?? "stone")} size={10} />
        </span>
        <span className="ell prow-name">{f.name}</span>
        <span className="prow-count">{count}</span>
        {/* All documents keeps the chevron's room, so every count lines up. */}
        <span className={`prow-chev${all ? " ghost" : ""}`} aria-hidden>
          <ChevronRightIcon />
        </span>
      </button>
    );
  };

  const phoneBody = (
    <>
      {scopeFolder ? (
        <PhoneHeader title={scopeFolder.name} back="Back to Files" onBack={() => p.onScope({ kind: "all" })} lined={lined}>
          <button
            type="button"
            className="btn ib tap"
            aria-label={`More actions for ${scopeFolder.name}`}
            aria-haspopup="menu"
            aria-expanded={p.folderMenuFor === scopeFolder.id}
            onClick={(e) => p.onFolderMenu(scopeFolder, e.currentTarget.getBoundingClientRect())}
          >
            <MoreIcon />
          </button>
          <AvatarButton email={p.email} open={p.accountOpen} onOpen={p.onAccountMenu} />
        </PhoneHeader>
      ) : (
        <PhoneHeader title="Files" large lined={lined}>
          <AvatarButton email={p.email} open={p.accountOpen} onOpen={p.onAccountMenu} />
        </PhoneHeader>
      )}
      <div style={sx("flex: 1; min-height: 0; position: relative; display: flex; flex-direction: column")}>
        <div key={viewKey} onScroll={(e) => setLined(e.currentTarget.scrollTop > 0)} className={`pscroll${viewDir ? ` stepin${viewDir === "back" ? " back" : ""}` : ""}${showFab ? " hasfab" : ""}`}>
          {scopeFolder && p.renamingFolder === scopeFolder.id && (
            <div className="prename">
              <FolderNameField
                initial={scopeFolder.name}
                folders={folders}
                exceptId={scopeFolder.id}
                label={`New name for ${scopeFolder.name}`}
                onCancel={() => p.onRenamingFolder?.(null)}
                onSave={(name) => {
                  p.onRenamingFolder?.(null);
                  if (name !== scopeFolder.name) p.onRenameFolder(scopeFolder, name);
                }}
              />
            </div>
          )}
          {searchBox}
          {/* Folders aren't searched, so a search shows only the files that match. */}
          {!scopeFolder && !term && (folders.length > 0 || fileCount > 0 || creating) && (
            <section aria-labelledby="ph-folders">
              <div className="psec stg" style={{ ["--i" as string]: 0 }}>
                <h2 id="ph-folders">Folders</h2>
                <button
                  type="button"
                  className="btn ptext"
                  disabled={atLimit}
                  title={atLimit ? `You have ${p.folderLimit} folders, the most an account can have. Delete one to make another.` : undefined}
                  onClick={() => setCreating(true)}
                >
                  <PlusIcon size={14} width={2} />
                  New folder
                </button>
              </div>
              <div className="pfolders stgl" style={{ ["--b" as string]: 1 }}>
                {phoneFolderRow({ id: "all", name: "All documents" })}
                {folders.map((f) => phoneFolderRow({ id: f.id, name: f.name, color: f.color, pending: f.pending }))}
                {creating && (
                  <div className="prename">
                    <FolderNameField
                      folders={folders}
                      label="New folder name"
                      onCancel={() => setCreating(false)}
                      onSave={(name) => {
                        setCreating(false);
                        p.onCreateFolder(name);
                      }}
                    />
                  </div>
                )}
              </div>
            </section>
          )}
          {listEmpty && !p.batch ? (
            <EmptyFiles folder={scopeFolder} onUpload={p.onPickFile} onSamples={!scopeFolder && fileCount === 0 ? p.onLoadSamples : undefined} />
          ) : (
            <section aria-labelledby="ph-files">
              {selecting ? (
                selectHeader(docsCount(total))
              ) : (
                <div ref={filesHead} className="psec stg" style={{ ["--i" as string]: 3 }}>
                  <h2 id="ph-files">
                    {term ? `${total} match${total === 1 ? "" : "es"}` : docsCount(filteredDocs.length)}
                    {uploading > 0 && ` · ${uploading} uploading`}
                  </h2>
                  {selectButton}
                </div>
              )}
              {p.batch && <BatchPanel batch={p.batch} onFile={p.onFileAll} onDismiss={p.onDismissBatch} />}
              {fileRows}
            </section>
          )}
        </div>
        {selecting && selectionBar}
        {showFab && (
          <button
            type="button"
            className={`btn fab${p.addOpen ? " on" : ""}`}
            // Floats over the list on purpose, so layout-check treats it as a layer of its own.
            data-layer="open"
            aria-label={scopeFolder ? `Add to ${scopeFolder.name}` : "Add files or a folder"}
            aria-haspopup="menu"
            aria-expanded={!!p.addOpen}
            onClick={(e) => p.onAddMenu?.(e.currentTarget.getBoundingClientRect())}
          >
            <PlusIcon size={24} width={2} />
          </button>
        )}
      </div>
    </>
  );
  return (
    <aside
      id="tab-files"
      className={`side enter${p.open ? "" : " shut"}`}
      aria-label="Files"
      inert={!isPhone && !p.open}
      style={sx("height: 100%")}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setFilesOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setFilesOver(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setFilesOver(false);
        if (e.dataTransfer.files.length) p.onDropFiles(e.dataTransfer.files);
      }}
    >
      <div className="sidein" style={{ ...sx("width: 272px; height: 100%; display: flex; flex-direction: column"), boxShadow: filesOver ? "inset 0 0 0 2px var(--c-17695a)" : undefined }}>
        {isPhone ? (
          phoneBody
        ) : (
          <>
            <div className="stg" style={{ ...sx("height: 52px; flex: none; display: flex; align-items: center; justify-content: space-between; padding: 0 10px 0 16px"), ["--i" as string]: 0 }}>
              <Wordmark size={24} />
              <button type="button" className="btn tap ib wide" onClick={p.onToggleSide} aria-label="Close files panel" title="Close files panel">
                <SidebarIcon />
              </button>
            </div>
            <div className="stg" style={{ ...sx("flex: none; padding: 2px 18px 8px; display: flex; align-items: baseline; gap: 8px"), ["--i" as string]: 1 }}>
              <h2 style={sx("margin: 0; font-size: 13px; font-weight: 600")}>Files</h2>
              {documents.length > 0 && <span style={{ font: `500 11px ${MONO}`, color: "var(--c-6e6a64)" }}>{documents.length}</span>}
            </div>
            <div className="stg" style={{ ...sx("flex: none; padding: 0 10px; display: flex; gap: 6px"), ["--i" as string]: 2 }}>
              <button
                type="button"
                className="btn tap"
                onClick={p.onPickFile}
                style={sx(
                  "flex: 1; min-width: 0; height: 34px; border: 0; background: var(--c-1d1c1a); color: var(--c-faf9f6); border-radius: 9px; display: inline-flex; align-items: center; justify-content: center; gap: 7px; font-size: 12.5px; font-weight: 500",
                )}
              >
                <UploadIcon size={15} />
                Upload
              </button>
              <button
                type="button"
                className="btn tap"
                onClick={p.onPickFolder}
                style={sx(
                  "flex: 1; min-width: 0; height: 34px; border: 1px solid var(--c-e7e4de); background: var(--c-ffffff); color: var(--c-1d1c1a); border-radius: 9px; display: inline-flex; align-items: center; justify-content: center; gap: 7px; font-size: 12.5px; white-space: nowrap",
                )}
              >
                <FolderIcon size={15} />
                Upload a folder
              </button>
            </div>
            <div style={sx("flex: 1; min-height: 0; position: relative; display: flex; flex-direction: column")}>
              <div style={sx("flex: 1; min-height: 0; overflow-y: auto; padding-bottom: 8px")}>
                <div className="stg" style={{ ...sx("padding: 16px 18px 6px; font-size: 11.5px; font-weight: 500; color: var(--c-6e6a64)"), ["--i" as string]: 3 }}>Folders</div>
                <div className="stgl" style={{ ...sx("padding: 0 10px; display: flex; flex-direction: column; gap: 1px"), ["--b" as string]: 4 }}>
                  {folderRow({ id: "all", name: "All documents" })}
                  {folders.map((f) => folderRow({ id: f.id, name: f.name, color: f.color, pending: f.pending, folder: f }))}
                  {creating ? (
                    <FolderNameField
                      folders={folders}
                      label="New folder name"
                      onCancel={() => setCreating(false)}
                      onSave={(name) => {
                        setCreating(false);
                        p.onCreateFolder(name);
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="btn fold"
                      disabled={atLimit}
                      title={atLimit ? `You have ${p.folderLimit} folders, the most an account can have. Delete one to make another.` : undefined}
                      onClick={() => setCreating(true)}
                      style={{ ...sx(FOLDER_ROW), color: atLimit ? "var(--c-b8b2a8)" : "var(--c-6e6a64)", fontSize: 13 }}
                    >
                      <span aria-hidden style={sx("width: 8px; display: inline-flex; justify-content: center; flex: none")}>
                        <PlusIcon size={11} width={2} />
                      </span>
                      <span style={sx("flex: 1")}>{atLimit ? `Folder limit reached (${p.folderLimit})` : "New folder"}</span>
                    </button>
                  )}
                </div>
                {selecting ? (
                  selectHeader(listTitle)
                ) : (
                  <div className="stg" style={{ ...sx("padding: 12px 10px 2px 18px; min-height: 36px; display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 11.5px; font-weight: 500; color: var(--c-6e6a64)"), ["--i" as string]: 6 }}>
                    <span className="ell" style={sx("flex: 1")}>
                      {listTitle}
                    </span>
                    <span className="ell" style={sx("flex: 0 1 auto")}>
                      {dragHint}
                    </span>
                    {selectButton}
                  </div>
                )}
                {p.batch && <BatchPanel batch={p.batch} onFile={p.onFileAll} onDismiss={p.onDismissBatch} />}
                {searchBox}
                {fileRows}
              </div>
              {selecting && selectionBar}
            </div>
            <div className="sfoot stg" style={{ ...sx("flex: none; padding-left: 10px; padding-right: 10px"), ["--i" as string]: 9 }}>
              {p.usage && fileCount > 0 && <UsageMeters usage={p.usage} />}
              <div aria-hidden style={sx("height: 1px; background: var(--c-e7e4de); margin: 0 8px 8px")} />
              <button
                type="button"
                className={`btn acctrow${p.accountOpen ? " on" : ""}`}
                aria-haspopup="menu"
                aria-expanded={p.accountOpen}
                aria-label={`Account and settings, ${p.email}`}
                onClick={(e) => p.onAccountMenu(e.currentTarget.getBoundingClientRect())}
                style={sx("width: 100%; height: 44px; border: 0; border-radius: 10px; display: flex; align-items: center; gap: 10px; padding: 0 8px; text-align: left; color: var(--c-4a4743)")}
              >
                <span
                  aria-hidden
                  style={sx("width: 28px; height: 28px; flex: none; border-radius: 99px; background: var(--c-e7e4de); display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 600; color: var(--c-4a4743)")}
                >
                  {initialOf(p.email)}
                </span>
                <span className="ell" style={sx("flex: 1; font-size: 12.5px")}>
                  {p.email}
                </span>
                <UpDownIcon />
              </button>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
