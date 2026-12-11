import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard for a UI bug Sujal found on the live site: in dark mode the chat area was a lighter
 * inset card beside a darker sidebar, so the two read as mismatched colours. The sidebar and
 * the chat area are now one surface in both themes. The web app has no DOM test runner, so
 * this reads the stylesheet.
 */
const css = readFileSync(new URL("../../web/src/app/globals.css", import.meta.url), "utf8");
const block = (selector: string) => {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} block`).toBeGreaterThan(-1);
  return css.slice(start, css.indexOf("}", start));
};
// The colour tokens: the light block is the first :root block that sets --side.
const tokens = (theme: string) => {
  let start = -1;
  do start = css.indexOf(`${theme} {`, start + 1);
  while (start > -1 && !css.slice(start, css.indexOf("}", start)).includes("--side:"));
  expect(start, `${theme} tokens`).toBeGreaterThan(-1);
  return css.slice(start, css.indexOf("}", start));
};
const token = (theme: string, name: string) => {
  const m = new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6});`).exec(tokens(theme));
  expect(m, `${name} in ${theme}`).not.toBeNull();
  return m![1]!.toUpperCase();
};

describe("sidebar and chat area are one surface", () => {
  for (const theme of [":root", ':root[data-theme="dark"]']) {
    it(`uses the same colour for both in ${theme === ":root" ? "light" : "dark"} mode`, () => {
      expect(token(theme, "--side")).toBe(token(theme, "--c-faf9f6"));
    });
  }

  it("draws the chat area flush, with no inset card, rounded corners or shadow", () => {
    const panel = block("\n.panel");
    expect(panel).not.toMatch(/margin|border-radius|box-shadow/);
    expect(panel).toContain("background: var(--c-faf9f6)");
  });

  it("draws the wide source column flush too, split by a hairline", () => {
    const sv = block("\n.svpanel");
    expect(sv).not.toMatch(/margin|border-radius|box-shadow/);
    expect(sv).toContain("border-left: 1px solid var(--c-e7e4de)");
  });

  it("puts no other colour behind the two", () => {
    const app = readFileSync(new URL("../../web/src/components/AppView.tsx", import.meta.url), "utf8");
    expect(app).toMatch(/className="approot"[^>]*background: var\(--c-faf9f6\)/);
  });
});
