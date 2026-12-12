"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSheetDrag } from "@/lib/sheet";
import { PICTURE_EXTENSIONS } from "@/lib/api";
import { ALL_DOT, dotStyle, FOLDER_HEX, MONO, SERIF, sx } from "@/lib/sx";
import type { FolderColor } from "@/lib/types";
import { MenuIcon, type MenuIconName } from "./icons";

/** The Sourced mark: a page with one highlighted line, the passage an answer came from. */
export function Logo({ size = 24 }: { size?: 24 | 26 }) {
  const big = size === 26;
  return (
    <span
      aria-hidden
      style={sx(
        `width: ${size}px; height: ${size}px; flex: none; border-radius: ${big ? 8 : 7}px; background: var(--c-17695a); display: inline-flex; flex-direction: column; justify-content: center; gap: 3px; padding: 0 6px; box-sizing: border-box`,
      )}
    >
      <span style={sx("height: 2px; border-radius: 2px; background: var(--a-255-255-255-0p75); width: 70%")} />
      <span style={sx(`height: ${big ? 4 : 3}px; border-radius: 2px; background: var(--c-f3e3b0); width: 100%`)} />
      <span style={sx("height: 2px; border-radius: 2px; background: var(--a-255-255-255-0p75); width: 50%")} />
    </span>
  );
}

/** Mark and name. 26/24 px on the sign-in page, 24/22 px in the sidebar. */
export function Wordmark({ size = 24 }: { size?: 24 | 26 }) {
  return (
    <div style={sx("display: flex; align-items: center; gap: 9px")}>
      <Logo size={size} />
      <span style={{ fontFamily: SERIF, fontSize: size === 26 ? 24 : 22, letterSpacing: "-0.01em", lineHeight: 1 }}>Sourced</span>
    </div>
  );
}

/** Three pulsing dots, as the prototype's thinking indicator. */
export function Dots({ color }: { color?: string }) {
  const s = color ? { background: color } : undefined;
  return (
    <span aria-hidden style={sx("display: inline-flex; gap: 4px")}>
      <span className="dot" style={s} />
      <span className="dot" style={s} />
      <span className="dot" style={s} />
    </span>
  );
}

export { FOLDER_HEX } from "@/lib/sx";

/** The type badge on a file row: a small page with the kind at its foot. */
/**
 * A folder's marker everywhere folders are listed, phone and desktop: a small square dot in the
 * folder's colour, or an outline square for All documents (no colour).
 */
export function FolderMark({ color, size = 8 }: { color?: FolderColor; size?: number }) {
  if (!color) return <span aria-hidden style={{ ...ALL_DOT, width: size, height: size }} />;
  return <span aria-hidden style={dotStyle(FOLDER_HEX[color], size)} />;
}

export const fileKind = (name: string) => {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf") return "PDF";
  if (ext === "docx" || ext === "doc") return "DOC";
  if (ext === "xlsx") return "XLS";
  if (ext === "pptx") return "PPT";
  if (ext === "html" || ext === "htm") return "HTML";
  if (ext === "csv") return "CSV";
  if (ext === "md" || ext === "markdown") return "MD";
  if (ext === "txt") return "TXT";
  if (PICTURE_EXTENSIONS.includes(`.${ext}`)) return "IMG";
  return "FILE";
};

/** Whole seconds left until `until` (a Date.now() value), updated once a second; 0 once it has passed. */
export function useSecondsLeft(until: number | null): number {
  const [now, setNow] = useState(() => (typeof window === "undefined" ? 0 : Date.now()));
  useEffect(() => {
    if (!until) return;
    const tick = () => {
      const n = Date.now();
      setNow(n);
      if (n >= until) clearInterval(t);
    };
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [until]);
  return until ? Math.max(0, Math.ceil((until - now) / 1000)) : 0;
}

/** The Date.now() value `seconds` from now, for useSecondsLeft. */
export const deadlineIn = (seconds: number) => Date.now() + seconds * 1000;

/** "45s", "3 min", "2 h": a short wait for a button or a hint. */
export const shortWait = (seconds: number) =>
  seconds < 90 ? `${seconds}s` : seconds < 90 * 60 ? `${Math.ceil(seconds / 60)} min` : `${Math.ceil(seconds / 3600)} h`;

/** A ref that always holds the latest value, for handlers read inside effects. */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  });
  return ref;
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
/** The focusable elements of a panel that are on screen (a phone-only Back or a desktop-only Close may be hidden). */
const focusables = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);

/**
 * The prototype's .ov layer: a centred dialog, or (with `sheet`) a bottom sheet on phones that a
 * finger can pull down to close. It stays mounted so it can animate out; while closed it is inert.
 * Focus moves in on open, Tab stays inside, Escape closes, and focus returns to where it was.
 */
export function Overlay({
  open,
  sheet = false,
  page = false,
  top = false,
  paused = false,
  labelledBy,
  onClose,
  panelStyle,
  children,
}: {
  open: boolean;
  sheet?: boolean;
  /** A whole screen on phones, sliding in from the right (Settings); a dialog on wider screens. */
  page?: boolean;
  /** Above the History dropdown and its menus (the prototype's .ov.top), for a confirm opened from them. */
  top?: boolean;
  /** Another dialog is open on top of this one: Escape and Tab are its, not this one's. */
  paused?: boolean;
  labelledBy: string;
  onClose: () => void;
  panelStyle: React.CSSProperties;
  children: React.ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const dim = useRef<HTMLSpanElement>(null);
  const closeRef = useLatest(onClose);
  const pausedRef = useLatest(paused);
  useSheetDrag({ open: open && sheet, sheet: panel, dim, onDismiss: onClose });
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => {
      const root = panel.current;
      const el = root ? (root.querySelector<HTMLElement>("[data-autofocus]") ?? focusables(root)[0]) : null;
      el?.focus();
    }, 30);
    const onKey = (e: KeyboardEvent) => {
      if (pausedRef.current) return;
      if (e.key === "Escape") {
        if (e.defaultPrevented) return;
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab" || !panel.current) return;
      const items = focusables(panel.current);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(t);
      document.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, [open, closeRef, pausedRef]);
  return (
    <div
      className={`ov${sheet ? " sheet" : ""}${page ? " page" : ""}${top ? " top" : ""}${open ? " on" : ""}`}
      aria-hidden={!open}
      inert={!open}
      onClick={(e) => {
        if (e.target === e.currentTarget || e.target === dim.current) onClose();
      }}
    >
      <span ref={dim} className="ovdim" aria-hidden />
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={labelledBy} style={panelStyle}>
        {children}
      </div>
    </div>
  );
}

export interface ConfirmOptions {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
}

/** The prototype's delete dialog, used for every confirm in the app. */
export function ConfirmDialog({
  open,
  request,
  top,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  request: ConfirmOptions | null;
  top?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Overlay
      open={open}
      top={top}
      labelledBy={top ? "dlg-top-title" : "dlg-title"}
      onClose={onCancel}
      panelStyle={sx(
        "width: min(92vw, 400px); background: var(--c-ffffff); border: 1px solid var(--c-e7e4de); border-radius: 18px; padding: 22px; box-shadow: var(--elev-3)",
      )}
    >
      <h2 id={top ? "dlg-top-title" : "dlg-title"} style={sx("margin: 0; font-size: 16px; font-weight: 600; letter-spacing: -0.01em")}>
        {request?.title ?? ""}
      </h2>
      <p style={sx("margin: 8px 0 0; font-size: 13.5px; line-height: 1.6; color: var(--c-4a4743); white-space: pre-line")}>{request?.body ?? ""}</p>
      <div style={sx("margin-top: 20px; display: flex; justify-content: flex-end; gap: 8px")}>
        <button
          type="button"
          className="btn tap"
          data-autofocus={request?.danger === false ? undefined : true}
          onClick={onCancel}
          style={sx("height: 36px; border: 1px solid var(--c-e7e4de); background: var(--c-ffffff); border-radius: 10px; padding: 0 14px; font-size: 13px; color: var(--c-1d1c1a)")}
        >
          Cancel
        </button>
        <button
          type="button"
          className="btn tap"
          data-autofocus={request?.danger === false ? true : undefined}
          onClick={onConfirm}
          style={sx(
            `height: 36px; border: 0; background: ${request?.danger === false ? "var(--c-1d1c1a)" : "var(--c-b42318)"}; border-radius: 10px; padding: 0 14px; font-size: 13px; font-weight: 500; color: var(--on)`,
          )}
        >
          {request?.confirmLabel ?? "Delete"}
        </button>
      </div>
    </Overlay>
  );
}

/** Promise-based confirm: `await confirm({...})` is true when the person confirms. */
export function useConfirm() {
  const [request, setRequest] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const [open, setOpen] = useState(false);

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        setRequest({ ...options, resolve });
        setOpen(true);
      }),
    [],
  );

  const close = useCallback(
    (ok: boolean) => {
      if (!open) return;
      request?.resolve(ok);
      setOpen(false);
    },
    [open, request],
  );
  const cancel = useCallback(() => close(false), [close]);
  const accept = useCallback(() => close(true), [close]);

  return { confirm, confirmOpen: open, confirmDialog: <ConfirmDialog open={open} request={request} onCancel={cancel} onConfirm={accept} /> };
}

export interface PopItem {
  label: string;
  icon: MenuIconName;
  hint?: string;
  danger?: boolean;
  /** Shown as information: muted and not pressable. */
  info?: boolean;
  /** Draw a divider above this item. */
  divider?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
}

/** Where a popover sits; `fromRight` when its button is at its right edge, so it grows from that corner. */
export type PopPos = ({ left: number; top: number; up?: false } | { left: number; bottom: number; up: true }) & { fromRight?: boolean };

/** Where the prototype opens the file menu: beside the button, or below it when there's no room, above when near the bottom. */
export function popPosition(rc: DOMRect): PopPos {
  const beside = rc.right + 250 < window.innerWidth;
  const left = beside ? rc.right + 6 : Math.max(8, Math.min(window.innerWidth - 244, rc.right - 236));
  const top = beside ? rc.top - 6 : rc.bottom + 6;
  const up = top + 230 > window.innerHeight;
  const fromRight = !beside;
  return up ? { up: true, left, bottom: Math.max(8, window.innerHeight - (beside ? rc.bottom + 6 : rc.top - 6)), fromRight } : { left, top, fromRight };
}

/**
 * The prototype's .pop menu: a 236 px popover beside its button that scales and fades from the
 * button's corner, with no dim layer (a transparent click-catcher closes it), arrow keys and
 * Escape; on phones a bottom sheet over a dim, with a grab handle, Cancel and drag-to-dismiss.
 */
export function PopMenu({
  open,
  pos,
  title,
  items,
  onClose,
  over = false,
  className = "",
  header,
}: {
  open: boolean;
  pos: PopPos | null;
  title: string;
  items: PopItem[];
  onClose: () => void;
  /** Above another popover (a chat's menu over the History dropdown): the prototype's .pop.over. */
  over?: boolean;
  /** Extra classes on the .pop, such as "acct" for the account menu's width. */
  className?: string;
  /** Shown in place of the title line (the account menu's avatar, email and usage); the title still names the menu. */
  header?: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const dim = useRef<HTMLButtonElement>(null);
  const closeRef = useLatest(onClose);
  useSheetDrag({ open, sheet, dim, onDismiss: onClose });
  useEffect(() => {
    if (!open) return;
    const el = ref.current;
    const before = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => el?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled):not([aria-disabled="true"])')?.focus(), 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // Handled: Escape closes one layer at a time, so the layers under this menu stay open.
      e.preventDefault();
      closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(t);
      document.removeEventListener("keydown", onKey);
      // Back to the button that opened it, unless the menu's action moved focus somewhere on purpose.
      if (!document.activeElement || document.activeElement === document.body || el?.contains(document.activeElement)) before?.focus?.();
    };
  }, [open, closeRef]);

  const onKey = (e: React.KeyboardEvent) => {
    // menuitem and menuitemradio (the Appearance switch), in page order.
    const list = ref.current ? [...ref.current.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled):not([aria-disabled="true"])')] : [];
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      (list[(i + 1) % list.length] ?? list[0])?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      (list[(i - 1 + list.length) % list.length] ?? list[0])?.focus();
    } else if (e.key === "Tab") {
      onClose();
    }
  };

  const posStyle: React.CSSProperties = pos
    ? pos.up
      ? { left: pos.left, top: "auto", bottom: pos.bottom }
      : { left: pos.left, top: pos.top }
    : { left: -999, top: 0 };

  return (
    <>
      <button ref={dim} type="button" className={`popscrim${over ? " over" : ""}${open ? " on" : ""}`} aria-label="Close menu" tabIndex={-1} onClick={onClose} />
      <div
        ref={sheet}
        className={`pop${over ? " over" : ""}${className ? ` ${className}` : ""}${open ? " on" : ""}${pos?.up ? " up" : ""}${pos?.fromRight ? " from-r" : ""}`}
        aria-hidden={!open}
        inert={!open}
        style={posStyle}
      >
        <div
          ref={ref}
          role="menu"
          aria-label={title}
          onKeyDown={onKey}
          style={sx(
            "background: var(--c-ffffff); border: 1px solid var(--c-e7e4de); border-radius: 12px; padding: 5px; box-shadow: var(--elev-2)",
          )}
        >
          <div data-sheet-handle="">
            <span className="grab" aria-hidden />
            {header ?? (
              <div className="ell poptitle" style={sx("padding: 7px 9px 5px; font-size: 11.5px; font-weight: 500; color: var(--c-6e6a64)")}>
                {title}
              </div>
            )}
          </div>
          {items.map((o) => (
            <div key={o.label}>
              {o.divider && <div role="separator" style={sx("height: 1px; background: var(--c-efece6); margin: 4px 6px")} />}
              <button
                type="button"
                role="menuitem"
                className="btn mi"
                disabled={o.disabled}
                aria-disabled={o.info || undefined}
                onClick={() => {
                  if (o.info || !o.onSelect) return;
                  onClose();
                  o.onSelect();
                }}
                style={{ color: o.danger ? "var(--c-b42318)" : o.info ? "var(--c-6e6a64)" : "var(--c-1d1c1a)", cursor: o.info ? "default" : undefined }}
              >
                <span aria-hidden style={sx("width: 16px; display: inline-flex; justify-content: center; flex: none")}>
                  <MenuIcon name={o.icon} />
                </span>
                <span className="ell" style={sx("flex: 1")}>
                  {o.label}
                </span>
                {o.hint && <span style={{ font: `500 11px ${MONO}`, color: "var(--c-8a867f)" }}>{o.hint}</span>}
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn tap ponly"
            onClick={onClose}
            style={sx("margin-top: 8px; width: 100%; height: 44px; border: 1px solid var(--c-e7e4de); background: var(--c-ffffff); border-radius: 10px; font-size: 14px; color: var(--c-4a4743)")}
          >
            Cancel
          </button>
        </div>
      </div>
    </>
  );
}
