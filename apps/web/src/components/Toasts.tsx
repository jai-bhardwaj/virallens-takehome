"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MOTION, reducedMotionNow } from "@/lib/motion";

export interface ToastOptions {
  tone?: "neutral" | "success" | "error";
  /** One action, such as Undo. */
  action?: { label: string; onClick: () => void };
  /** How long it stays, in ms. Errors stay a little longer. */
  duration?: number;
}

interface Toast extends ToastOptions {
  id: number;
  text: string;
  closing: boolean;
}

/** Short messages at the bottom of the screen (top on phones, above the keyboard). At most three at once. */
export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    setToasts((list) => list.map((t) => (t.id === id ? { ...t, closing: true } : t)));
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), reducedMotionNow() ? 0 : MOTION.base);
  }, []);

  const toast = useCallback(
    (text: string, options: ToastOptions = {}) => {
      const id = nextId.current++;
      setToasts((list) => [...list.filter((t) => !t.closing).slice(-2), { id, text, closing: false, ...options }]);
      const ms = options.duration ?? (options.tone === "error" ? 6000 : 3500);
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), ms),
      );
      return id;
    },
    [dismiss],
  );

  useEffect(() => {
    const all = timers.current;
    return () => all.forEach(clearTimeout);
  }, []);

  const element = (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 z-[70] flex flex-col items-center gap-2 px-3 max-md:top-[calc(10px+var(--safe-top))] md:bottom-6"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.tone === "error" ? "alert" : "status"}
          data-state={t.closing ? "closed" : "open"}
          className={`toast pointer-events-auto flex max-w-[min(92vw,28rem)] items-center gap-3 rounded-xl px-4 py-2.5 text-sm shadow-lg ${
            t.tone === "error" ? "bg-red-700 text-white" : "bg-sand-900 text-white"
          }`}
        >
          {t.tone === "success" && (
            <span aria-hidden className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-accent-400 text-[10px]">
              ✓
            </span>
          )}
          <span className="min-w-0 flex-1">{t.text}</span>
          {t.action && (
            <button
              type="button"
              onClick={() => {
                t.action!.onClick();
                dismiss(t.id);
              }}
              className="press tap -my-1 rounded-md px-2 py-1 font-medium text-[#f3e3b0] hover:bg-white/10"
            >
              {t.action.label}
            </button>
          )}
          <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)} className="tap -my-1 -mr-1 rounded-md px-1.5 text-white/60 hover:text-white">
            ×
          </button>
        </div>
      ))}
    </div>
  );

  return { toast, toasts: element };
}
