"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fileKind } from "@/lib/api";

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-sm"
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 24 24" width={size * 0.6} height={size * 0.6} fill="none" stroke="currentColor" strokeWidth={2}>
        <path d="M7 3h7l5 5v13H7z" strokeLinejoin="round" />
        <path d="M14 3v5h5" strokeLinejoin="round" />
        <path d="M10 13h6M10 17h4" strokeLinecap="round" />
      </svg>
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
      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[10px] font-bold ring-1 ring-inset ${kind.tone}`}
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

/** Accessible confirm dialog on the native <dialog> element: focus is trapped and Escape cancels. */
export function useConfirm() {
  const [request, setRequest] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (request && !ref.current?.open) ref.current?.showModal();
  }, [request]);

  const confirm = useCallback(
    (options: ConfirmOptions) => new Promise<boolean>((resolve) => setRequest({ ...options, resolve })),
    [],
  );

  function close(ok: boolean) {
    request?.resolve(ok);
    ref.current?.close();
    setRequest(null);
  }

  const dialog = (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close(false);
      }}
      aria-labelledby="confirm-title"
      className="m-auto w-[min(92vw,26rem)] rounded-xl border border-slate-200 p-0 shadow-xl backdrop:bg-slate-900/40"
    >
      {request && (
        <div className="p-5">
          <h2 id="confirm-title" className="text-base font-semibold text-slate-900">
            {request.title}
          </h2>
          <p className="mt-2 whitespace-pre-line text-sm text-slate-600">{request.body}</p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => close(false)} className="btn-secondary">
              Cancel
            </button>
            <button
              type="button"
              autoFocus
              onClick={() => close(true)}
              className={request.danger ? "btn-danger" : "btn-primary"}
            >
              {request.confirmLabel}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );

  return { confirm, dialog };
}
