"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSheetDrag } from "@/lib/sheet";
import { sx } from "@/lib/sx";
import type { Source } from "@/lib/types";
import { CloseIcon } from "./icons";
import { SourceDetail } from "./MessageView";

/**
 * The right-hand source viewer: it exists only while a source is open (a citation number or a source
 * chip opens it). At 1200 px and up it is a third column that pushes the chat narrower; from 768 to
 * 1199 px it slides over the chat from the right with a light scrim; on phones it is a bottom sheet with
 * a grab handle, rendered at the end of <body> so no ancestor's transform can trap it. The phone sheet
 * is as tall as its passage; a long one opens at half height and can be pulled up to full height, and
 * pulling it down or flicking it closes it (useSheetDrag). It keeps its last source, and its scrim,
 * while it animates shut. Closes with its X, the scrim, a drag down or Escape (AppView).
 */
export function SourceViewer({
  source,
  phone,
  wide,
  onClose,
}: {
  /** The open source, or null when the viewer is shut. */
  source: Source | null;
  phone: boolean;
  /** At least 1200 px wide: the viewer sits beside the chat, so focus stays where it was. */
  wide: boolean;
  onClose: () => void;
}) {
  const open = !!source;
  const [last, setLast] = useState<Source | null>(source);
  if (source && source !== last) setLast(source);
  const shown = source ?? last;
  const closeBtn = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const dim = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useSheetDrag({ open, sheet, dim, half: true, onDismiss: onClose });
  // A newly opened source starts at the top of its passage.
  const shownKey = shown ? `${shown.documentId}-${shown.n}-${shown.version}` : "";
  useLayoutEffect(() => {
    if (open && body.current) body.current.scrollTop = 0;
  }, [open, shownKey]);

  // Below 1200 px the viewer covers the chat, so focus moves into it, and back again when it shuts.
  useEffect(() => {
    if (!open || wide) return;
    const before = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => closeBtn.current?.focus(), 80);
    return () => {
      clearTimeout(t);
      if (before && document.contains(before)) before.focus();
    };
  }, [open, wide]);

  const viewer = (
    <>
      <button ref={dim} type="button" className={`svscrim${open ? " on" : ""}`} aria-label="Close source" tabIndex={-1} onClick={onClose} />
      <aside ref={sheet} id="source-panel" className={`sv${open ? " open" : ""}`} aria-label="Source" aria-hidden={!open} inert={!open}>
        <div className="svpanel">
          <div className="svhead" data-sheet-handle="">
            <div className="svgrab">
              <span className="grab" aria-hidden />
            </div>
            <div style={sx("height: 52px; display: flex; align-items: center; gap: 8px; padding: 0 8px 0 16px")}>
              <h2 className="t15" style={sx("margin: 0; font-size: 14px; font-weight: 600")}>
                Source {shown?.n ?? ""}
              </h2>
              <button ref={closeBtn} type="button" className="btn tap ib" onClick={onClose} aria-label="Close source" title="Close (Esc)" style={sx("margin-left: auto")}>
                <CloseIcon />
              </button>
            </div>
          </div>
          <div ref={body} className="svbody">
            {shown && (
              <div className="fade" key={shownKey}>
                <SourceDetail s={shown} />
                <p className="t13" style={sx("margin: 12px 4px 0; font-size: 12px; line-height: 1.5; color: var(--c-6e6a64)")}>
                  {shown.kind === "cited"
                    ? "Highlighted words are the exact text the answer quoted. They were checked against this version of the file."
                    : "This is the passage that came closest to your question. Nothing in it was quoted as an answer."}
                </p>
              </div>
            )}
          </div>
        </div>
      </aside>
    </>
  );
  return phone && typeof document !== "undefined" ? createPortal(viewer, document.body) : viewer;
}
