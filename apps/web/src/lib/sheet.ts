"use client";

import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

/** Phones only: wider windows show these as popovers and dialogs, which don't drag. */
const PHONE = "(max-width: 767px)";
/** How far a finger moves before a press becomes a drag (px). */
const SLOP = 6;
/** The most a sheet gives when pulled up past its top (px): iOS's rubber band. */
const RUBBER = 90;
/** Faster than this (px per ms) a release counts as a flick and goes on to the next stop. */
const FLICK = 0.45;
/** A sheet taller than this share of the screen gets a half-height stop... */
const HALF_IF_TALLER = 0.62;
/** ...where this share of the screen shows. */
const HALF_SHOWS = 0.52;

const rubber = (x: number) => (1 - 1 / ((x * 0.55) / RUBBER + 1)) * RUBBER;

export interface SheetDragOptions {
  /** Whether the sheet is open. Dragging is on only while it is, and only on phones. */
  open: boolean;
  /** The element that moves; its CSS places the open sheet at translateY(var(--sheet-y, 0px)). */
  sheet: RefObject<HTMLElement | null>;
  /** The dim behind it, whose opacity follows the sheet down. */
  dim?: RefObject<HTMLElement | null>;
  /** Offer a half-height stop when the sheet is taller than about 60% of the screen. It opens there. */
  half?: boolean;
  /** Called when a drag or a flick closes the sheet. */
  onDismiss: () => void;
}

interface Gesture {
  id: number;
  x0: number;
  y0: number;
  /** Started on the handle or header, where any vertical drag moves the sheet. */
  handle: boolean;
  /** The scrolling element under the finger, if any. */
  scroller: HTMLElement | null;
  dragging: boolean;
  /** The sheet's height and its rest position when the drag began. */
  height: number;
  base: number;
  y: number;
  samples: { t: number; y: number }[];
}

/** The nearest element between `from` and the sheet that can scroll up and down. */
function scrollerUnder(from: Element, sheet: HTMLElement): HTMLElement | null {
  for (let el: Element | null = from; el; el = el.parentElement) {
    if (el instanceof HTMLElement && el.scrollHeight > el.clientHeight + 1) {
      const oy = getComputedStyle(el).overflowY;
      if (oy === "auto" || oy === "scroll") return el;
    }
    if (el === sheet) break;
  }
  return null;
}

/** Downward speed at release, in px per ms, from the last 100 ms of movement. */
function velocity(samples: { t: number; y: number }[]): number {
  const last = samples[samples.length - 1];
  if (!last) return 0;
  const first = samples.find((s) => last.t - s.t <= 100) ?? last;
  const dt = last.t - first.t;
  return dt > 0 ? (last.y - first.y) / dt : 0;
}

/**
 * Drag-to-dismiss for a phone bottom sheet, with pointer events. The sheet follows the finger 1:1,
 * gives like a rubber band when pulled up past its top, and on release closes (dragged far enough, or
 * flicked down) or springs back to the nearest stop: full height, or half height for a tall sheet.
 *
 * It never fights a scroll: a drag starts from the handle or header ([data-sheet-handle]), from content
 * that doesn't scroll, or from scrolling content only when it is already at its top and the finger moves
 * down (at the half stop any vertical drag moves the sheet, as on iOS). Mice drag only by the handle, so
 * text in the sheet can still be selected.
 *
 * Writes go straight to the element's style; the dim and the sheet's own CSS transitions take over
 * again on release, so closing plays the same exit as a tap on Close.
 */
export function useSheetDrag({ open, sheet, dim, half = false, onDismiss }: SheetDragOptions) {
  const dismissRef = useRef(onDismiss);
  useEffect(() => {
    dismissRef.current = onDismiss;
  });
  // Where the sheet rests now: 0 is fully open, more is lower (at the half-height stop).
  const rest = useRef(0);
  // The half-height stop for this opening, 0 when the sheet has none.
  const halfStop = useRef(0);

  // Before the opening frame is painted: pick the stop it opens at, and start its content at the top.
  useLayoutEffect(() => {
    const el = sheet.current;
    if (!el) return;
    rest.current = 0;
    halfStop.current = 0;
    el.style.removeProperty("--sheet-y");
    if (!open || !half || !window.matchMedia(PHONE).matches) return;
    const vh = window.innerHeight;
    const h = el.offsetHeight;
    if (h > vh * HALF_IF_TALLER) {
      halfStop.current = rest.current = Math.round(h - vh * HALF_SHOWS);
      el.style.setProperty("--sheet-y", `${rest.current}px`);
    }
  }, [open, half, sheet]);

  useEffect(() => {
    const el = sheet.current;
    if (!open || !el) return;
    let g: Gesture | null = null;
    // A drag that ends over a button must not press it.
    let dragEndedAt = -1;

    const place = (y: number, height: number) => {
      el.style.transform = `translate3d(0, ${y}px, 0)`;
      const d = dim?.current;
      if (d) {
        // Full dim down to the lowest stop, then fading to nothing as the sheet reaches the bottom.
        const from = halfStop.current;
        const k = 1 - (y - from) / Math.max(1, height - from);
        d.style.opacity = String(Math.min(1, Math.max(0, k)));
      }
    };
    // Hands the sheet and its dim back to CSS, which animates them from where the finger left them.
    const release = () => {
      el.style.removeProperty("transform");
      delete el.dataset.dragging;
      const d = dim?.current;
      if (d) {
        d.style.removeProperty("opacity");
        d.style.removeProperty("transition");
      }
    };

    const canStart = (gs: Gesture, dy: number) => {
      if (gs.handle || rest.current > 0) return true;
      if (!gs.scroller) return true;
      return dy > 0 && gs.scroller.scrollTop <= 0;
    };

    const onDown = (e: PointerEvent) => {
      if (g || !e.isPrimary || e.button !== 0 || !window.matchMedia(PHONE).matches) return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target || target.closest("input, textarea, select, [contenteditable='true'], [data-no-drag]")) return;
      const handle = !!target.closest("[data-sheet-handle]");
      if (e.pointerType === "mouse" && !handle) return;
      g = {
        id: e.pointerId,
        x0: e.clientX,
        y0: e.clientY,
        handle,
        scroller: handle ? null : scrollerUnder(target, el),
        dragging: false,
        height: 0,
        base: 0,
        y: 0,
        samples: [],
      };
    };

    const onMove = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.id) return;
      if (!g.dragging) {
        const dx = e.clientX - g.x0;
        const dy = e.clientY - g.y0;
        if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
        // Sideways (a wide table) or a scroll the content should have: not ours.
        if (Math.abs(dx) > Math.abs(dy) || !canStart(g, dy)) {
          g = null;
          return;
        }
        g.dragging = true;
        g.height = el.offsetHeight;
        // Where it is on screen now, which differs from its rest position while it is still opening.
        const t = getComputedStyle(el).transform;
        g.base = t && t !== "none" ? new DOMMatrixReadOnly(t).m42 : rest.current;
        // Start from here, so the sheet doesn't jump by the slop.
        g.y0 = e.clientY;
        el.dataset.dragging = "";
        const d = dim?.current;
        if (d) d.style.transition = "none";
        if (e.pointerType !== "touch") {
          try {
            el.setPointerCapture(e.pointerId);
          } catch {
            // The pointer is already gone; the up or cancel listener ends the drag.
          }
        }
      }
      const raw = g.base + (e.clientY - g.y0);
      g.y = raw < 0 ? -rubber(-raw) : raw;
      g.samples.push({ t: e.timeStamp, y: e.clientY });
      if (g.samples.length > 12) g.samples.shift();
      place(g.y, g.height);
    };

    const settle = (gs: Gesture, v: number) => {
      const y = gs.y;
      const stops = halfStop.current > 0 ? [0, halfStop.current] : [0];
      const lowest = stops[stops.length - 1];
      // Far enough below the lowest stop to close on a slow release: a third of what shows, 60 to 150 px.
      const far = Math.min(150, Math.max(60, (gs.height - lowest) / 3));
      let to: number | "close";
      if (v > FLICK) to = stops.find((s) => s > y + 1) ?? "close";
      else if (v < -FLICK) to = [...stops].reverse().find((s) => s < y - 1) ?? 0;
      else if (y > lowest + far) to = "close";
      else to = stops.reduce((a, b) => (Math.abs(b - y) < Math.abs(a - y) ? b : a));
      if (to === "close") {
        // Hold this spot as the rest position until the close lands, so nothing in between can jump.
        el.style.setProperty("--sheet-y", `${y}px`);
        release();
        dismissRef.current();
        return;
      }
      rest.current = to;
      el.style.setProperty("--sheet-y", `${to}px`);
      release();
    };

    const onUp = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.id) return;
      const gs = g;
      g = null;
      if (!gs.dragging) return;
      dragEndedAt = e.timeStamp;
      settle(gs, e.type === "pointercancel" ? 0 : velocity(gs.samples));
    };

    // Touch: once a drag has begun, the browser must not also scroll or bounce the content under it.
    // Pointer events reach us before the matching touchmove, so the decision is already made here.
    const onTouchMove = (e: TouchEvent) => {
      if (g?.dragging && e.cancelable) e.preventDefault();
    };
    const onClick = (e: MouseEvent) => {
      if (dragEndedAt >= 0 && e.timeStamp - dragEndedAt < 400) {
        e.preventDefault();
        e.stopPropagation();
      }
      dragEndedAt = -1;
    };

    el.addEventListener("pointerdown", onDown);
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("click", onClick, true);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("click", onClick, true);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      // Closed some other way mid-drag (Escape, a tap elsewhere): let CSS take it from here.
      if (g?.dragging) release();
    };
  }, [open, sheet, dim]);
}
