"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fileKind } from "@/lib/api";
import { afterExit, MOTION, usePresence } from "@/lib/motion";
import type { FolderColor } from "@/lib/types";

/** The Sourced mark: a page with one highlighted line, the passage an answer came from. */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 flex-col justify-center rounded-lg bg-accent-600 shadow-sm"
      style={{ width: size, height: size, gap: Math.max(2, size * 0.11), padding: `0 ${size * 0.22}px` }}
    >
      <span className="block rounded-full bg-white/75" style={{ height: Math.max(1.5, size * 0.07), width: "70%" }} />
      <span className="block rounded-full bg-[#f3e3b0]" style={{ height: Math.max(3, size * 0.15), width: "100%" }} />
      <span className="block rounded-full bg-white/75" style={{ height: Math.max(1.5, size * 0.07), width: "50%" }} />
    </span>
  );
}

export function Wordmark({ size = 28 }: { size?: number }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <Logo size={size} />
      <span className="font-serif leading-none tracking-[-0.01em]" style={{ fontSize: size * 0.86 }}>
        Sourced
      </span>
    </span>
  );
}

export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={`animate-spin text-current ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function FileBadge({ name }: { name: string }) {
  const kind = fileKind(name);
  return (
    <span
      aria-hidden
      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md font-mono text-[10px] font-semibold ring-1 ring-inset ${kind.tone}`}
    >
      {kind.label}
    </span>
  );
}

export function CheckIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="currentColor" aria-hidden>
      <path
        fillRule="evenodd"
        d="M16.7 5.3a1 1 0 0 1 0 1.4l-8 8a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L8 12.6l7.3-7.3a1 1 0 0 1 1.4 0Z"
        clipRule="evenodd"
      />
    </svg>
  );
}

/** Whole seconds left until `until` (a Date.now() value), updated once a second; 0 once it has passed. */
export function useSecondsLeft(until: number | null): number {
  // No clock read while the page is prerendered on the server: Next.js refuses Date.now() there,
  // and the value only matters once `until` is set, which happens in the browser.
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

interface ConfirmOptions {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
}

/** Accessible confirm dialog on the native <dialog> element: focus is trapped and Escape cancels. A bottom sheet on phones. */
export function useConfirm() {
  const [request, setRequest] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const [closing, setClosing] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (request && !ref.current?.open) ref.current?.showModal();
  }, [request]);

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        setClosing(false);
        setRequest({ ...options, resolve });
      }),
    [],
  );

  function close(ok: boolean) {
    if (!request || closing) return;
    request.resolve(ok);
    setClosing(true);
    void afterExit(MOTION.base).then(() => {
      ref.current?.close();
      setRequest(null);
      setClosing(false);
    });
  }

  const dialog = (
    <dialog
      ref={ref}
      data-state={closing ? "closed" : "open"}
      onCancel={(e) => {
        e.preventDefault();
        close(false);
      }}
      onClick={(e) => {
        // A click on the backdrop (the dialog element itself, outside its content) cancels.
        if (e.target === e.currentTarget) close(false);
      }}
      aria-labelledby="confirm-title"
      className="dialog m-auto w-[min(92vw,26rem)] rounded-2xl border border-sand-200 bg-white p-0 text-sand-900 shadow-xl"
    >
      {request && (
        <div className="p-5">
          <span aria-hidden className="mx-auto mb-3 block h-1 w-9 rounded-full bg-sand-300 md:hidden" />
          <h2 id="confirm-title" className="text-base font-semibold">
            {request.title}
          </h2>
          <p className="mt-2 whitespace-pre-line text-sm text-sand-600">{request.body}</p>
          <div className="mt-5 flex justify-end gap-2 max-md:flex-col-reverse">
            <button type="button" onClick={() => close(false)} className="btn-secondary tap">
              Cancel
            </button>
            <button type="button" autoFocus onClick={() => close(true)} className={`${request.danger ? "btn-danger" : "btn-primary"} tap`}>
              {request.confirmLabel}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );

  return { confirm, dialog };
}

/** A grey placeholder block with a moving sheen. */
export function Skeleton({ className = "" }: { className?: string }) {
  return <span aria-hidden className={`skeleton block ${className}`} />;
}

export const FOLDER_HEX: Record<FolderColor, string> = {
  blue: "#6F86A6",
  sage: "#7E9C74",
  tan: "#C29466",
  clay: "#B5715B",
  teal: "#4F8F87",
  ochre: "#C9A23F",
  rose: "#B87C8A",
  stone: "#8A857D",
};

export function FolderDot({ color, size = 8 }: { color: FolderColor; size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-block shrink-0 rounded-[3px]"
      style={{ width: size, height: size, background: FOLDER_HEX[color] }}
    />
  );
}

interface MenuButtonProps {
  /** Accessible name of the button that opens the menu. */
  label: string;
  trigger: React.ReactNode;
  triggerClassName?: string;
  /** Width and extras for the menu, e.g. "w-56". On desktop it opens under the button (or above it near the
   * bottom of the window), in a fixed layer so scrolling lists don't clip it; phones show it as a bottom sheet. */
  menuClassName?: string;
  /** Which edge of the button the menu lines up with. */
  align?: "left" | "right";
  title?: string;
  disabled?: boolean;
  children: (close: () => void) => React.ReactNode;
}

/** A button with a pop-up menu: Escape and outside clicks close it, arrow keys move between items. */
export function MenuButton({ label, trigger, triggerClassName = "", menuClassName = "w-56", align = "right", title, disabled, children }: MenuButtonProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<React.CSSProperties>({});
  const { mounted, state } = usePresence(open, MOTION.fast);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const first = menu.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled), input');
    first?.focus();
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    // The menu is fixed to where the button was; if what's behind it scrolls, close it.
    const onScroll = (e: Event) => {
      if (!menu.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    const r = button.current?.getBoundingClientRect();
    if (r) {
      const below = window.innerHeight - r.bottom;
      const horizontal = align === "right" ? { right: Math.max(8, window.innerWidth - r.right) } : { left: Math.max(8, r.left) };
      setPos(below < 280 && r.top > below ? { ...horizontal, bottom: window.innerHeight - r.top + 4 } : { ...horizontal, top: r.bottom + 4 });
    }
    setOpen(true);
  }

  function onMenuKey(e: React.KeyboardEvent) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])];
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[next].focus();
  }

  return (
    <div ref={wrap} className="relative">
      <button
        ref={button}
        type="button"
        aria-label={label}
        title={title ?? label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={toggle}
        className={triggerClassName}
      >
        {trigger}
      </button>
      {mounted && (
        <>
          <div className="menu-scrim" data-state={state} aria-hidden onClick={close} />
          <div
            ref={menu}
            role="menu"
            aria-label={label}
            data-state={state}
            onKeyDown={onMenuKey}
            style={{ position: "fixed", ...pos }}
            className={`menu z-50 max-h-[min(70dvh,420px)] overflow-y-auto rounded-xl border border-sand-200 bg-white py-1 text-sm shadow-lg ${menuClassName}`}
          >
            {children(close)}
          </div>
        </>
      )}
    </div>
  );
}

/** One row in a MenuButton menu. */
export function MenuItem({
  onSelect,
  children,
  danger,
  disabled,
}: {
  onSelect: () => void;
  children: React.ReactNode;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onSelect}
      className={`tap flex w-full items-center gap-2.5 px-3 py-2 text-left outline-none hover:bg-sand-100 focus-visible:bg-sand-100 disabled:opacity-40 max-md:py-3 ${
        danger ? "text-red-700 hover:bg-red-50 focus-visible:bg-red-50" : "text-sand-900"
      }`}
    >
      {children}
    </button>
  );
}
