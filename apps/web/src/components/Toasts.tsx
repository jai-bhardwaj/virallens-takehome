"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { sx } from "@/lib/sx";

export interface ToastAction {
  label: string;
  onClick: () => void;
  primary?: boolean;
}

export interface ToastOptions {
  tone?: "neutral" | "error";
  actions?: ToastAction[];
  /** How long it stays, in ms. The prototype's 3.4 s, or 7 s with actions; errors 6 s. */
  duration?: number;
}

export interface ToastState {
  text: string;
  tone: "neutral" | "error";
  actions: ToastAction[];
}

/** The prototype's toast: one at a time at the top centre, dark, with optional action buttons. */
export function ToastView({ toast, open, onDismiss }: { toast: ToastState | null; open: boolean; onDismiss: () => void }) {
  return (
    <div className={`toast${open ? " on" : ""}`} aria-hidden={!open} role={toast?.tone === "error" ? "alert" : "status"}>
      <div
        style={sx(
          "background: var(--c-1d1c1a); color: var(--c-faf9f6); border-radius: 14px; padding: 10px 10px 10px 16px; font-size: 13px; box-shadow: 0 12px 30px -12px var(--a-0-0-0-0p35); max-width: 92vw; display: flex; align-items: center; gap: 12px; flex-wrap: wrap",
        )}
      >
        {toast?.tone === "error" && <span aria-hidden style={sx("width: 7px; height: 7px; flex: none; border-radius: 9px; background: var(--c-f0a08f)")} />}
        <span style={sx("min-width: 0; flex: 1 1 auto")}>{toast?.text}</span>
        {toast?.actions.map((a) => (
          <button
            key={a.label}
            type="button"
            className="btn tap"
            tabIndex={open ? 0 : -1}
            onClick={() => {
              a.onClick();
              onDismiss();
            }}
            style={sx(
              `height: 30px; border: 0; border-radius: 9px; padding: 0 12px; font-size: 12.5px; font-weight: 500; ${a.primary ? "background: var(--c-faf9f6); color: var(--c-1d1c1a)" : "background: transparent; color: var(--c-d9d5cd)"}`,
            )}
          >
            {a.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function useToasts() {
  const [toast, setToast] = useState<ToastState | null>(null);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const dismiss = useCallback(() => {
    clearTimeout(timer.current);
    setOpen(false);
  }, []);

  const show = useCallback((text: string, options: ToastOptions = {}) => {
    clearTimeout(timer.current);
    const actions = options.actions ?? [];
    setToast({ text, tone: options.tone ?? "neutral", actions });
    setOpen(true);
    const ms = options.duration ?? (options.tone === "error" ? 6000 : actions.length ? 7000 : 3400);
    timer.current = setTimeout(() => setOpen(false), ms);
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);

  return { toast: show, dismissToast: dismiss, toastView: <ToastView toast={toast} open={open} onDismiss={dismiss} /> };
}
