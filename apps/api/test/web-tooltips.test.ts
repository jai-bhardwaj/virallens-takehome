import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guards for two UI bugs Sujal found on the live site: the browser's own tooltip on a file row
 * ("Drag onto a folder to move it") sat on top of the "Hidden instructions blocked" note, and
 * the note was cut off at the sidebar's edge. The web app has no DOM test runner, so these
 * read the component source.
 */
const src = (f: string) => readFileSync(new URL(`../../web/src/components/${f}`, import.meta.url), "utf8");

describe("tooltips and popovers don't overlap or get cut off", () => {
  it("file rows carry no browser tooltip that could cover the row's own popovers", () => {
    const sidebar = src("Sidebar.tsx");
    const row = sidebar.slice(sidebar.indexOf("draggable={"), sidebar.indexOf("onDragStart={p.onDragStart}"));
    expect(row).not.toContain("title=");
    expect(sidebar).not.toContain('"Drag onto a folder to move it"');
  });

  it("renders the hidden-instructions note in its own layer on the page, outside the sidebar", () => {
    const sidebar = src("Sidebar.tsx");
    const badge = sidebar.slice(sidebar.indexOf("export function InjectionBadge"), sidebar.indexOf("export interface UploadItem"));
    expect(badge).toMatch(/createPortal\(\s*<div[\s\S]*className="hintpop"[\s\S]*document\.body/);
    // It stays inside the window: its left edge and width are clamped to the viewport.
    expect(badge).toContain("window.innerWidth - width - 8");
  });

  it("no button that opens a menu or dialog also has a browser tooltip", () => {
    for (const f of ["AppView.tsx", "Sidebar.tsx", "HistoryMenu.tsx", "PhoneHeader.tsx"]) {
      const text = src(f);
      for (const m of text.matchAll(/aria-haspopup/g)) {
        // The opening tag: from its "<" to the line that closes it with ">".
        const open = text.lastIndexOf("<", m.index);
        const tag = text.slice(open, m.index + text.slice(m.index).search(/\n\s*>\s*\n/));
        expect(tag, `${f}: a menu button with a title`).not.toContain("title=");
      }
    }
  });
});
