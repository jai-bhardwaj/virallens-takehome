"use client";

import { useEffect, useRef } from "react";
import type { ScopeItem } from "@/lib/scope";
import { useSheetDrag } from "@/lib/sheet";
import { MONO, sx } from "@/lib/sx";
import type { Scope } from "@/lib/types";
import { useLatest } from "./ui";

/**
 * The prototype's scope menu (.menu): "This chat answers from" under the header chip, "Ask within"
 * above the composer chip. All documents, Folders, then One file, with a search box past 8 files.
 * On desktop it scales and fades from the chip's corner; on phones it is a bottom sheet over a dim,
 * with a grab handle and drag-to-dismiss.
 */
export function ScopeMenu({
  open,
  heading,
  placement,
  items,
  searchOn,
  query,
  onQuery,
  onPick,
  onClose,
  anchor,
}: {
  open: boolean;
  heading: string;
  placement: "below" | "above";
  items: ScopeItem[];
  searchOn: boolean;
  query: string;
  onQuery: (q: string) => void;
  onPick: (s: Scope) => void;
  onClose: () => void;
  /** The element holding the trigger and the menu; a press outside it closes the menu. */
  anchor: React.RefObject<HTMLElement | null>;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const dim = useRef<HTMLButtonElement>(null);
  const closeRef = useLatest(onClose);
  useSheetDrag({ open, sheet: menu, dim, onDismiss: onClose });
  useEffect(() => {
    if (!open) return;
    // On a phone the search box isn't focused first: its keyboard would cover the sheet.
    const first = window.matchMedia("(max-width: 767px)").matches ? '[role="menuitem"]' : 'input, [role="menuitem"]';
    const t = setTimeout(() => menu.current?.querySelector<HTMLElement>(first)?.focus(), 30);
    const onDown = (e: PointerEvent) => {
      if (!anchor.current?.contains(e.target as Node)) closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      closeRef.current();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(t);
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, anchor, closeRef]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const list = menu.current ? [...menu.current.querySelectorAll<HTMLElement>('[role="menuitem"]')] : [];
    if (!list.length) return;
    e.preventDefault();
    const i = list.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "ArrowDown" ? (i + 1) % list.length : i <= 0 ? list.length - 1 : i - 1;
    list[next].focus();
  };

  return (
    <>
      {/* The dim under the phone sheet (nothing on desktop, where a press outside closes the menu). */}
      <button ref={dim} type="button" className={`menuscrim${open ? " on" : ""}`} aria-label="Close menu" tabIndex={-1} onClick={onClose} />
      <div
        ref={menu}
        className={`menu ${placement}${open ? " on" : ""}`}
        aria-hidden={!open}
        inert={!open}
        role="menu"
        aria-label={heading}
        onKeyDown={onKey}
        style={sx("background: var(--c-ffffff); border: 1px solid var(--c-e7e4de); box-shadow: 0 16px 40px -16px var(--a-29-28-26-0p25)")}
      >
        <div data-sheet-handle="">
          <span className="grab" aria-hidden />
          <div style={sx("padding: 6px 8px; font-size: 11.5px; color: var(--c-6e6a64)")}>{heading}</div>
        </div>
        {searchOn && (
          <div style={sx("padding: 2px 4px 6px")}>
            <input
              type="search"
              className="msearch"
              aria-label="Find a file or folder"
              value={query}
              onChange={(e) => onQuery(e.target.value)}
              placeholder="Find a file or folder"
              style={sx("width: 100%; height: 32px; border: 1px solid var(--c-e7e4de); background: var(--c-ffffff); border-radius: 9px; padding: 0 10px; font: inherit; font-size: 13px; color: var(--c-1d1c1a); outline: none")}
            />
          </div>
        )}
        {items.map((o, i) =>
          o.kind === "heading" ? (
            <div key={`h${i}`} style={sx("padding: 10px 8px 4px; font-size: 11.5px; color: var(--c-6e6a64)")}>
              {o.name}
            </div>
          ) : (
            <button
              key={`i${i}`}
              type="button"
              role="menuitem"
              className="btn fold"
              onClick={() => onPick(o.scope)}
              style={sx(
                "width: 100%; min-height: 34px; border: 0; border-radius: 8px; display: flex; align-items: center; gap: 10px; padding: 0 8px; font-size: 13px; color: var(--c-1d1c1a); text-align: left",
              )}
            >
              <span style={o.dot} />
              <span style={sx("flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis")}>{o.name}</span>
              <span style={{ font: `500 11px ${MONO}`, color: "var(--c-6e6a64)" }}>{o.mark}</span>
            </button>
          ),
        )}
      </div>
    </>
  );
}
