/**
 * Light, dark or system appearance. The choice lives in localStorage on this device; the html element's
 * data-theme attribute ("light" or "dark") picks the colour tokens in globals.css. THEME_INIT runs in
 * <head> before first paint so a dark page never flashes light.
 */
import { useSyncExternalStore } from "react";
import { DARK_QUERY, KEY } from "./theme-init";

export type ThemePref = "light" | "dark" | "system";
export const THEME_PREFS: readonly ThemePref[] = ["light", "dark", "system"];
const PAGE = { light: "#FAF9F6", dark: "#1C1B19" } as const;

function isPref(v: unknown): v is ThemePref {
  return v === "light" || v === "dark" || v === "system";
}

export function readThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return isPref(v) ? v : "system";
  } catch {
    return "system";
  }
}

function resolved(pref: ThemePref): "light" | "dark" {
  if (pref !== "system") return pref;
  return window.matchMedia(DARK_QUERY).matches ? "dark" : "light";
}

/**
 * Swaps the colour tokens. Every colour changes in the same frame: transitions are off for that one
 * style change (.theme-swap in globals.css), so buttons and rows that ease their own colours on hover
 * don't fade one by one behind the rest. When the person picks a theme, the whole page cross-fades
 * once, as a single short View Transition, where the browser has them.
 */
function apply(pref: ThemePref, crossFade = false): void {
  const root = document.documentElement;
  const mode = resolved(pref);
  const swap = () => {
    root.classList.add("theme-swap");
    root.dataset.theme = mode;
    // The browser bar on phones follows the page, also when the choice differs from the device setting.
    document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
      m.content = PAGE[mode];
    });
    // Reading layout applies the new colours now, with transitions off; then they come back on.
    void document.body.offsetHeight;
    root.classList.remove("theme-swap");
  };
  if (root.dataset.theme === mode) return swap();
  if (crossFade && typeof document.startViewTransition === "function") document.startViewTransition(swap);
  else swap();
}

const listeners = new Set<() => void>();

export function setThemePref(pref: ThemePref): void {
  try {
    localStorage.setItem(KEY, pref);
  } catch {
    // Private mode: the choice still applies to this page.
  }
  apply(pref, true);
  listeners.forEach((l) => l());
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  const mq = window.matchMedia(DARK_QUERY);
  // System follows the device as it changes; another tab's choice follows too.
  const onDevice = () => {
    if (readThemePref() === "system") apply("system");
    onChange();
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    apply(readThemePref());
    onChange();
  };
  mq.addEventListener("change", onDevice);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    mq.removeEventListener("change", onDevice);
    window.removeEventListener("storage", onStorage);
  };
}

export function useThemePref(): ThemePref {
  return useSyncExternalStore(subscribe, readThemePref, () => "system");
}
