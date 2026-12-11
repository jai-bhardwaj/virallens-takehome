"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MONO, SERIF, sx } from "@/lib/sx";

/** The Sourced mark: a page with one highlighted line, the passage an answer came from. */
export function Logo({ size = 24 }: { size?: 24 | 26 }) {
  const big = size === 26;
  return (
    <span
      aria-hidden
      style={sx(
        `width: ${size}px; height: ${size}px; flex: none; border-radius: ${big ? 8 : 7}px; background: #17695A; display: inline-flex; flex-direction: column; justify-content: center; gap: 3px; padding: 0 6px; box-sizing: border-box`,
      )}
    >
      <span style={sx("height: 2px; border-radius: 2px; background: rgba(255,255,255,.75); width: 70%")} />
      <span style={sx(`height: ${big ? 4 : 3}px; border-radius: 2px; background: #F3E3B0; width: 100%`)} />
      <span style={sx("height: 2px; border-radius: 2px; background: rgba(255,255,255,.75); width: 50%")} />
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

/** A placeholder block with a moving sheen. */
export function Skeleton({ style }: { style?: React.CSSProperties }) {
  return <span aria-hidden className="skel" style={style} />;
}

export { FOLDER_HEX } from "@/lib/sx";

/** The type badge on a file row: a small page with the kind at its foot. */
export function KindBadge({ kind }: { kind: string }) {
  return (
    <span
      aria-hidden
      style={{
        ...sx(
          "width: 26px; height: 30px; flex: none; border: 1px solid #D9D5CD; background: #fff; border-radius: 4px; display: flex; align-items: flex-end; justify-content: center; padding-bottom: 3px; color: #4A4743",
        ),
        font: `600 8px ${MONO}`,
      }}
    >
      {kind}
    </span>
  );
}

export const fileKind = (name: string) => {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf") return "PDF";
  if (ext === "docx" || ext === "doc") return "DOC";
  if (ext === "csv") return "CSV";
  if (ext === "md" || ext === "markdown") return "MD";
  return "TXT";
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

/**
 * The prototype's .ov layer: a centred dialog, or (with `sheet`) a bottom sheet on phones.
 * It stays mounted so it can fade out; while closed it is inert. Focus moves in on open,
 * Tab stays inside, Escape closes, and focus returns to where it was.
 */
export function Overlay({
  open,
  sheet = false,
  labelledBy,
  onClose,
  panelStyle,
  children,
}: {
  open: boolean;
  sheet?: boolean;
  labelledBy: string;
  onClose: () => void;
  panelStyle: React.CSSProperties;
  children: React.ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useLatest(onClose);
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => {
      const el = panel.current?.querySelector<HTMLElement>("[data-autofocus]") ?? panel.current?.querySelector<HTMLElement>(FOCUSABLE);
      el?.focus();
    }, 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab" || !panel.current) return;
      const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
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
  }, [open, closeRef]);
  return (
    <div
      className={`ov${sheet ? " sheet" : ""}${open ? " on" : ""}`}
      aria-hidden={!open}
      inert={!open}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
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
  onCancel,
  onConfirm,
}: {
  open: boolean;
  request: ConfirmOptions | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Overlay
      open={open}
      labelledBy="dlg-title"
      onClose={onCancel}
      panelStyle={sx(
        "width: min(92vw, 400px); background: #fff; border: 1px solid #E7E4DE; border-radius: 18px; padding: 22px; box-shadow: 0 24px 60px -20px rgba(29,28,26,.35)",
      )}
    >
      <h2 id="dlg-title" style={sx("margin: 0; font-size: 16px; font-weight: 600; letter-spacing: -0.01em")}>
        {request?.title ?? ""}
      </h2>
      <p style={sx("margin: 8px 0 0; font-size: 13.5px; line-height: 1.6; color: #4A4743; white-space: pre-line")}>{request?.body ?? ""}</p>
      <div style={sx("margin-top: 20px; display: flex; justify-content: flex-end; gap: 8px")}>
        <button
          type="button"
          className="btn tap"
          onClick={onCancel}
          style={sx("height: 36px; border: 1px solid #E7E4DE; background: #fff; border-radius: 10px; padding: 0 14px; font-size: 13px; color: #1D1C1A")}
        >
          Cancel
        </button>
        <button
          type="button"
          className="btn tap"
          data-autofocus
          onClick={onConfirm}
          style={sx(
            `height: 36px; border: 0; background: ${request?.danger === false ? "#1D1C1A" : "#B42318"}; border-radius: 10px; padding: 0 14px; font-size: 13px; font-weight: 500; color: #fff`,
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
