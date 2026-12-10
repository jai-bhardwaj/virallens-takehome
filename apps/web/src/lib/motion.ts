"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * The motion tokens, mirrored from globals.css (--motion-*), for code that has to
 * wait for an exit animation before it unmounts something.
 */
export const MOTION = { fast: 120, base: 200, slow: 320, slower: 500 } as const;

const REDUCED = "(prefers-reduced-motion: reduce)";

function subscribeReduced(onChange: () => void) {
  const mq = window.matchMedia(REDUCED);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/** True when the user asked the system for less motion. False while prerendering. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReduced,
    () => window.matchMedia(REDUCED).matches,
    () => false,
  );
}

export const reducedMotionNow = () => typeof window !== "undefined" && window.matchMedia(REDUCED).matches;

/** Waits for an exit animation (or not at all when motion is reduced). */
export const afterExit = (ms: number = MOTION.base) =>
  new Promise<void>((resolve) => setTimeout(resolve, reducedMotionNow() ? 0 : ms));

/**
 * Keeps something mounted long enough to play its exit animation.
 * `state` is "open" while shown and "closed" while it animates out; put it on data-state.
 */
export function usePresence(open: boolean, exitMs: number = MOTION.base) {
  const [mounted, setMounted] = useState(open);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setMounted(true);
  }
  useEffect(() => {
    if (open) return;
    const t = setTimeout(() => setMounted(false), reducedMotionNow() ? 0 : exitMs);
    return () => clearTimeout(t);
  }, [open, exitMs]);
  return { mounted: open || mounted, state: open ? ("open" as const) : ("closed" as const) };
}

/**
 * Reveals already-verified text a few characters per frame, so a finished answer reads
 * as if it were being written. The text is complete and checked before this starts; this
 * only paces how it appears. Citation markers and **bold** are never shown half-typed.
 */
export function useReveal(text: string, active: boolean, msTotal = 900) {
  const [shown, setShown] = useState(active ? 0 : text.length);
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    let start = 0;
    const total = text.length;
    const step = (t: number) => {
      if (!start) start = t;
      const n = reducedMotionNow() ? total : Math.min(total, Math.ceil(((t - start) / msTotal) * total));
      setShown(n);
      if (n < total) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [text, active, msTotal]);
  // Once it's no longer the fresh answer (another question was asked), show it whole.
  const done = !active || shown >= text.length;
  return { text: done ? text : safeCut(text, shown), done };
}

/** Cuts text at n without leaving half a "[12]" marker or an unclosed "**". */
function safeCut(text: string, n: number): string {
  let cut = text.slice(0, n);
  const open = cut.lastIndexOf("[");
  if (open !== -1 && !cut.slice(open).includes("]") && /^\[\d*$/.test(cut.slice(open))) cut = cut.slice(0, open);
  if ((cut.match(/\*\*/g) ?? []).length % 2 === 1) {
    const last = cut.lastIndexOf("**");
    cut = cut.slice(0, last) + cut.slice(last + 2);
  }
  return cut;
}
