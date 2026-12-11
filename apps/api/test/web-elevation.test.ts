import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Sujal: "why are we not using shadows where needed and will look premium?" Floating surfaces
 * now share one elevation scale (--elev-1/2/3/up), tuned separately for light and dark, instead
 * of a different hand-written shadow each. Flat surfaces stay flat. Reads the source, since the
 * web app has no DOM test runner.
 */
const web = new URL("../../web/src/", import.meta.url);
const css = readFileSync(new URL("app/globals.css", web), "utf8");
const components = readdirSync(new URL("components/", web))
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => [f, readFileSync(new URL(`components/${f}`, web), "utf8")] as const);
const tsx = (f: string) => components.find(([n]) => n === f)![1];

describe("one elevation scale for every floating surface", () => {
  it("defines four levels for light and again for dark", () => {
    const dark = css.slice(css.indexOf(':root[data-theme="dark"] {'));
    for (const level of ["1", "2", "3", "up"]) {
      expect(css).toMatch(new RegExp(`--elev-${level}: `));
      expect(dark).toMatch(new RegExp(`--elev-${level}: `));
    }
  });

  it("puts menus, popovers, dialogs, sheets, toasts, the composer and the main panel on it", () => {
    expect(css).toMatch(/\n\.panel \{[^}]*box-shadow: var\(--elev-1\)/);
    expect(css).toMatch(/\n\.slash \{[^}]*box-shadow: var\(--elev-2\)/);
    expect(css).toMatch(/\n\.hintpop \{[^}]*box-shadow: var\(--elev-2\)/);
    expect(css).toMatch(/\n\.citepop \{[^}]*box-shadow: var\(--elev-2\)/);
    expect(css).toMatch(/\n\.msgpill \{[^}]*box-shadow: var\(--elev-1\)/);
    expect(css).toMatch(/\.ov\.sheet > \[role="dialog"\] \{[^}]*var\(--elev-up\)/);
    expect(tsx("ui.tsx")).toContain("box-shadow: var(--elev-3)"); // dialogs
    expect(tsx("ui.tsx")).toContain("box-shadow: var(--elev-2)"); // menus
    expect(tsx("HistoryMenu.tsx")).toContain("box-shadow: var(--elev-2)");
    expect(tsx("ScopeMenu.tsx")).toContain("box-shadow: var(--elev-2)");
    expect(tsx("Toasts.tsx")).toContain("box-shadow: var(--elev-2)");
    expect(tsx("Settings.tsx")).toContain("box-shadow: var(--elev-3)");
    expect(tsx("AppView.tsx")).toMatch(/border-radius: 22px; padding: 10px 10px 10px 18px; box-shadow: var\(--elev-2\)/); // composer
  });

  it("leaves no hand-written drop shadow outside the scale", () => {
    // A drop shadow has a y offset and a blur; focus rings ("0 0 0 2px") and hairlines are fine.
    const drop = /box-shadow:[^;"`]*\b0 -?\d+px \d+px/;
    for (const [name, text] of components) expect(text, name).not.toMatch(drop);
    const outsideTokens = css.replace(/--elev-[\w]+: [^;]+;/g, "");
    expect(outsideTokens).not.toMatch(/box-shadow:\s*0 -?\d+px \d+px -?\d+px var\(--a-/);
  });
});
