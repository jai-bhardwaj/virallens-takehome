"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * The motion tokens, mirrored from globals.css (--dur-* and --ease-ios), for code that has to wait
 * for an exit animation before it unmounts something. Keep the two in step.
 */
export const MOTION = {
  /** A press going down. */
  press: 100,
  /** Colour and hover changes. */
  fast: 150,
  /** A desktop menu or popover opening, and closing. */
  pop: 180,
  popOut: 130,
  /** Something leaving: a sheet, a panel, a removed row on a phone. */
  exit: 220,
  /** A new message rising in. */
  msg: 250,
  /** Sheets, panels and tab pages coming in, and a sheet springing back after a drag. */
  panel: 360,
  /** Spring settles (folders, the + button). */
  settle: 450,
  /** The desktop Files panel opening or closing, and the chat moving with it: no spring. */
  side: 280,
  /** A whole screen fading in or out. */
  screen: 400,
} as const;

/** iOS's sheet curve, for motion that JS drives. */
export const EASE_IOS = "cubic-bezier(0.32, 0.72, 0, 1)";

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
export const afterExit = (ms: number = MOTION.exit) =>
  new Promise<void>((resolve) => setTimeout(resolve, reducedMotionNow() ? 0 : ms));

/**
 * Keeps something mounted long enough to play its exit animation.
 * `state` is "open" while shown and "closed" while it animates out; put it on data-state.
 */
export function usePresence(open: boolean, exitMs: number = MOTION.exit) {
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
 * Reveals already-verified text a word at a time, so a finished answer reads as if it were being
 * written. The text is complete and checked before this starts; this only paces how it appears.
 * Whole words only (a half word would grow past the line end and jump to the next line), table rows
 * only once complete, and citation markers and **bold** are never shown half-typed. Longer answers
 * take a little longer, up to 1.6 s.
 */
export function useReveal(text: string, active: boolean, msTotal = Math.min(1600, Math.max(700, text.length * 3))) {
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

/** A Markdown table's separator row (|---|:--:|). */
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;

/**
 * Cuts text near n so the shown part never reflows as it grows: at the end of a word, before a
 * table row that isn't complete (and before a table's header until its separator row is complete,
 * so it never shows as a paragraph first), and without half a "[12]" marker or an unclosed "**".
 */
export function safeCut(text: string, n: number): string {
  if (n >= text.length) return text;
  let end = Math.max(0, n);
  if (end > 0 && !/\s/.test(text[end])) {
    const space = Math.max(text.lastIndexOf(" ", end - 1), text.lastIndexOf("\n", end - 1));
    end = space >= 0 ? space + 1 : 0;
  }
  let cut = text.slice(0, end);
  const lineStart = cut.lastIndexOf("\n") + 1;
  const partial = cut.slice(lineStart).trimStart();
  const prevLine = cut.slice(0, Math.max(0, lineStart - 1)).split("\n").pop() ?? "";
  if (partial.startsWith("|") || (/^[:-]/.test(partial) && prevLine.trimStart().startsWith("|"))) cut = cut.slice(0, lineStart);
  const nextLine = text.slice(cut.length).split("\n", 1)[0];
  if (cut.endsWith("\n") && TABLE_RULE.test(nextLine)) {
    const head = cut.slice(0, -1);
    const headStart = head.lastIndexOf("\n") + 1;
    if (head.slice(headStart).trimStart().startsWith("|")) cut = cut.slice(0, headStart);
  }
  const open = cut.lastIndexOf("[");
  if (open !== -1 && !cut.slice(open).includes("]") && /^\[\d*$/.test(cut.slice(open))) cut = cut.slice(0, open);
  if ((cut.match(/\*\*/g) ?? []).length % 2 === 1) {
    const last = cut.lastIndexOf("**");
    cut = cut.slice(0, last) + cut.slice(last + 2);
  }
  return cut;
}
