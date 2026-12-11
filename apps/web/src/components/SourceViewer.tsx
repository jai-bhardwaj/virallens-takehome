"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { sx } from "@/lib/sx";
import type { Source } from "@/lib/types";
import { CloseIcon } from "./icons";
import { SourceDetail } from "./MessageView";

/**
 * The right-hand source viewer: it exists only while a source is open (a citation number or a source
 * chip opens it). At 1200 px and up it is a third column that pushes the chat narrower; from 768 to
 * 1199 px it slides over the chat from the right with a light scrim; on phones it is a sheet from the
 * bottom with a grab handle, rendered at the end of <body> so no ancestor's transform can trap it.
 * It keeps its last source while it animates shut. Closes with its X, the scrim or Escape (AppView).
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
      {open && <button type="button" className="svscrim fade" aria-label="Close source" tabIndex={-1} onClick={onClose} />}
      <aside id="source-panel" className={`sv${open ? " open" : ""}`} aria-label="Source" aria-hidden={!open} inert={!open}>
        <div className="svpanel">
          <div className="svgrab" style={sx("flex: none")}>
            <span className="grab" aria-hidden />
          </div>
          <div style={sx("height: 52px; flex: none; display: flex; align-items: center; gap: 8px; padding: 0 8px 0 16px")}>
            <h2 style={sx("margin: 0; font-size: 14px; font-weight: 600")}>Source {shown?.n ?? ""}</h2>
            <button ref={closeBtn} type="button" className="btn tap ib" onClick={onClose} aria-label="Close source" title="Close (Esc)" style={sx("margin-left: auto")}>
              <CloseIcon />
            </button>
          </div>
          <div style={sx("flex: 1; min-height: 0; overflow-y: auto; padding: 2px 12px 16px")}>
            {shown && (
              <div className="rise" key={`${shown.documentId}-${shown.n}-${shown.version}`}>
                <SourceDetail s={shown} />
                <p style={sx("margin: 12px 4px 0; font-size: 12px; line-height: 1.5; color: var(--c-6e6a64)")}>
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
