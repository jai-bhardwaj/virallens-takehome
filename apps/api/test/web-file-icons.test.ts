import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard for a UI gap Sujal found: the desktop file list drew a plain grey "PDF" tile while the
 * phone list drew the coloured file-type icon. Both now draw the same icon. The web app has no
 * DOM test runner, so this reads the component source.
 */
const src = (f: string) => readFileSync(new URL(`../../web/src/components/${f}`, import.meta.url), "utf8");

describe("file icons are the same on every screen", () => {
  it("draws every file row with the one file-type icon, phone or desktop", () => {
    const sidebar = src("Sidebar.tsx");
    expect(sidebar).not.toContain("KindBadge");
    expect(sidebar).toMatch(/<FileTypeIcon kind=\{p\.kind\} size=\{p\.isPhone \? 36 : 32\} \/>/);
  });

  it("keeps no second, older file badge around to drift back in", () => {
    expect(src("ui.tsx")).not.toContain("export function KindBadge");
  });
});

describe("folders carry the same coloured dot on every screen", () => {
  it("phone folder rows use the dot, not a folder icon or a stack icon", () => {
    const sidebar = src("Sidebar.tsx");
    const row = sidebar.slice(sidebar.indexOf("const phoneFolderRow"), sidebar.indexOf("const phoneBody"));
    expect(row).toContain("<FolderMark");
    expect(row).not.toMatch(/FolderGlyph|StackIcon/);
  });

  it("desktop rows and the Move sheet use the same shared dot", () => {
    const sidebar = src("Sidebar.tsx");
    const desk = sidebar.slice(sidebar.indexOf("onDragLeave={() => setDropOn(null)}"), sidebar.indexOf("const phoneFolderRow"));
    expect(desk).toContain("<FolderMark");
    expect(src("Dialogs.tsx")).toContain("<FolderMark");
    expect(src("ui.tsx")).toContain("export function FolderMark");
  });
});
