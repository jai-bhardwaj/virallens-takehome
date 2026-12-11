import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard for a UI bug Sujal found on the live site: in dark mode the frame around the floating chat
 * panel was a lighter grey than the sidebar, so the two read as different colours. The backdrop
 * now uses the sidebar's own colour token in both themes; the floating panel stays as it is.
 * The web app has no DOM test runner, so this reads the source.
 */
const css = readFileSync(new URL("../../web/src/app/globals.css", import.meta.url), "utf8");
const app = readFileSync(new URL("../../web/src/components/AppView.tsx", import.meta.url), "utf8");

describe("the sidebar and the frame around the floating panel are one colour", () => {
  it("paints the app backdrop with the sidebar's colour token", () => {
    expect(app).toMatch(/className="approot"[^>]*background: var\(--side\)/);
    expect(css).toMatch(/\.side \{[^}]*background: var\(--side\)/);
  });

  it("keeps the main area as a floating panel, inset with a border and rounded corners", () => {
    const start = css.indexOf("\n.panel {");
    const panel = css.slice(start, css.indexOf("}", start));
    expect(panel).toMatch(/margin: 10px/);
    expect(panel).toMatch(/border-radius: 16px/);
    expect(panel).toMatch(/border: 1px solid/);
  });
});
