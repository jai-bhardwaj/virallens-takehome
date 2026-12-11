import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Sujal asked for the chat's messages to match a reference screenshot of Claude Duet's chat,
 * "see the dimensions and references properly". These are the values measured from it (at 2x):
 * 26 px corners, 11 by 16 px padding, 1.5 line height, 24 px between messages, a warm bubble for
 * the person and a grey one for the answer, a chip above the answer, and actions beside it.
 * The web app has no DOM test runner, so this reads the source.
 */
const css = readFileSync(new URL("../../web/src/app/globals.css", import.meta.url), "utf8");
const view = readFileSync(new URL("../../web/src/components/MessageView.tsx", import.meta.url), "utf8");
const app = readFileSync(new URL("../../web/src/components/AppView.tsx", import.meta.url), "utf8");
const rule = (sel: string) => {
  const i = css.indexOf(`\n${sel} {`);
  expect(i, `${sel} rule`).toBeGreaterThan(-1);
  return css.slice(i, css.indexOf("}", i));
};

describe("chat bubbles match the measured reference", () => {
  it("draws the person's message and the answer as bubbles with the measured shape", () => {
    for (const sel of [".ubub", ".abub"]) {
      expect(rule(sel)).toMatch(/border-radius: 26px/);
      expect(rule(sel)).toMatch(/padding: 11px 16px/);
      expect(rule(sel)).toMatch(/line-height: 1\.5/);
    }
    expect(rule(".ubub")).toMatch(/background: var\(--bub-user\)/);
    expect(rule(".abub")).toMatch(/background: var\(--bub-ai\)/);
    expect(view).toContain('<p className="ubub">');
    expect(view).toContain('<div className="abub">');
  });

  it("keeps the app's own colours: only the sizes come from the reference", () => {
    // Sujal: "why are you changing the color?" The person's bubble keeps its warm grey token and
    // an answer keeps no fill, in light and dark alike (the tokens are set once, on :root).
    expect(css).toMatch(/--bub-user: var\(--c-efece6\);/);
    expect(css).toMatch(/--bub-ai: transparent;/);
    expect(css.match(/--bub-user:/g)).toHaveLength(1);
    expect(css.match(/--bub-ai:/g)).toHaveLength(1);
  });

  it("gives an answer with a table the whole column, so its columns stay in view", () => {
    expect(rule(".arow:has(.md-table)")).toMatch(/max-width: 100%/);
  });

  it("spaces messages 24 px apart", () => {
    expect(app).toMatch(/className=\{opening \? "tbody topen" : "tbody"\} style=\{sx\("[^"]*gap: 24px/);
  });

  it("puts the scope chip above the answer and real actions beside it", () => {
    expect(view).toContain('<div className="ctxchip t13">');
    // The chip must not clip its own curved line (drawn outside it with ::before).
    expect(rule(".ctxchip")).not.toMatch(/overflow: hidden/);
    expect(view).toMatch(/aria-label=\{copied \? "Copied" : "Copy answer"\}/);
    expect(view).toMatch(/aria-label="Ask again"/);
  });

  it("sets the answer's actions like Claude Duet: a small pill under the answer, not floating beside it", () => {
    // Sujal: "this is bad not right let's fix this like claude", then a Claude Duet reference with a
    // hairline pill, a soft shadow, a ... menu and the time beside it.
    const row = rule(".msgact");
    expect(row).not.toMatch(/position: absolute/);
    expect(row).toMatch(/margin: 4px 0 0 16px/);
    const pill = rule(".msgpill");
    expect(pill).toMatch(/border: 1px solid var\(--c-e7e4de\)/);
    expect(pill).toMatch(/box-shadow: var\(--elev-1\)/);
    expect(rule(".mact")).toMatch(/background: transparent/);
    expect(view).toMatch(/aria-label="More actions for this answer" aria-haspopup="menu"/);
    for (const item of ["Copy answer", "Copy with sources", "Copy as Markdown"]) expect(view).toContain(`label: "${item}"`);
    expect(rule(".msgtime")).toMatch(/font-size: 12px/);
    expect(css).toMatch(/\.amsg\.latest \.msgact,\s*\.amsg:hover \.msgact,\s*\.msgact\.open,\s*\.msgact:focus-within \{\s*opacity: 1;/);
  });
});

describe("Copy answer gives plain text", () => {
  it("drops citation numbers and Markdown bold", async () => {
    const src = view.slice(view.indexOf("export const plainAnswer"), view.indexOf("/**", view.indexOf("export const plainAnswer")));
    const body = src.replace("export const plainAnswer = ", "").replace(/;\s*$/, "");
    // Evaluate the one-line helper as written in the component.
    const plainAnswer = new Function(`return ${body.replace(/\(text: string\)/, "(text)")}`)() as (t: string) => string;
    expect(plainAnswer("Notice is **sixty (60) days** [1]. After a breach [2], fifteen days [1].")).toBe("Notice is sixty (60) days. After a breach, fifteen days.");
  });
});
