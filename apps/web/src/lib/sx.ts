import type { CSSProperties } from "react";
import type { FolderColor } from "./types";

/**
 * Inline styles written as CSS text, so the markup can carry the prototype's declarations
 * unchanged ("height: 34px; border: 0; ..."). Parsed once per distinct string.
 */
const cache = new Map<string, CSSProperties>();

export function sx(css: string): CSSProperties {
  const hit = cache.get(css);
  if (hit) return hit;
  const out: Record<string, string> = {};
  for (const decl of css.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim();
    const value = decl.slice(i + 1).trim();
    if (!prop || !value) continue;
    const key = prop.startsWith("--") ? prop : prop.replace(/^-(webkit|moz|ms)-/, (_, v: string) => v.charAt(0).toUpperCase() + v.slice(1) + "-").replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    out[key] = value;
  }
  cache.set(css, out);
  return out;
}

/** The prototype's font stacks, pointed at the next/font variables. */
export const MONO = "var(--font-geist-mono), ui-monospace, monospace";
export const SERIF = "var(--font-instrument-serif), Georgia, serif";

/** Square colour dot, as the prototype's dot(color, size). */
export const dotStyle = (color: string, size = 8): CSSProperties => ({
  width: size,
  height: size,
  borderRadius: 3,
  flex: "none",
  background: color,
});

/** Outline square for "All documents". */
export const ALL_DOT: CSSProperties = sx("width: 8px; height: 8px; border-radius: 3px; flex: none; border: 1.5px solid var(--c-1d1c1a)");
/** Outline page for one file. */
export const FILE_DOT: CSSProperties = sx("width: 8px; height: 10px; border-radius: 2px; flex: none; border: 1.5px solid var(--c-1d1c1a)");

/** Folder colours. The first three are the prototype's Legal, Finance and People. */
export const FOLDER_HEX: Record<FolderColor, string> = {
  blue: "var(--c-6f86a6)",
  sage: "var(--c-7e9c74)",
  tan: "var(--c-c29466)",
  clay: "var(--c-b5715b)",
  teal: "var(--c-4f8f87)",
  ochre: "var(--c-c9a23f)",
  rose: "var(--c-b87c8a)",
  stone: "var(--c-8a857d)",
};

