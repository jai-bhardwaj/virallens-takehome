import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Sujal: "this 19,20 1,9 refrences within the output is looking bad how does notebook llm do it?"
 * Citations are now small, quiet, slightly raised numbers in a neutral fill (no dark accent fill,
 * no monospace, no border); side-by-side citations share one badge; a source isn't repeated in
 * one sentence; hover or focus previews the file and the quoted words. Quotes are still checked
 * on the server exactly as before. The web app has no DOM test runner, so this reads the source.
 */
const css = readFileSync(new URL("../../web/src/app/globals.css", import.meta.url), "utf8");
const src = readFileSync(new URL("../../web/src/components/AnswerText.tsx", import.meta.url), "utf8");
const rule = (sel: string) => {
  const i = css.indexOf(`\n${sel} {`);
  expect(i, sel).toBeGreaterThan(-1);
  return css.slice(i, css.indexOf("}", i));
};

describe("citations look like NotebookLM's", () => {
  it("draws a small, raised, quiet number with no border, accent fill or monospace", () => {
    const c = rule(".cite");
    expect(c).toMatch(/height: 15px/);
    expect(c).toMatch(/top: -0\.32em/);
    expect(c).toMatch(/border: 0/);
    expect(c).toMatch(/background: var\(--c-efece6\)/);
    expect(c).toMatch(/font: 600 10px\/1 var\(--font-sans/);
    expect(c).not.toMatch(/--font-mono|--c-17695a/);
    expect(rule(".cite.on")).not.toMatch(/--c-17695a/);
    expect(css).not.toMatch(/\n\.pill \{/);
  });

  it("merges citations side by side into one badge and drops a repeat within a sentence", () => {
    expect(src).toContain('ns.length <= 2 ? ns.join(", ") : `${ns[0]} +${ns.length - 1}`');
    expect(src).toMatch(/\.filter\(\(n\) => !seen\.has\(n\)\)/);
    // The "seen" set starts over at each sentence's end.
    expect(src).toMatch(/if \(part && \/\[\.!\?\]\(\?:\\s\|\$\)\/\.test\(part\)\) seen = new Set\(\);/);
  });

  it("previews the file and the quoted words on hover or focus, on the soft shadow", () => {
    expect(src).toMatch(/onMouseEnter=\{\(e\) => show\(ns, e\.currentTarget\)\}/);
    expect(src).toMatch(/onFocus=\{\(e\) => show\(ns, e\.currentTarget\)\}/);
    expect(src).toContain('<div className="citepop" role="tooltip"');
    expect(rule(".citepop")).toMatch(/box-shadow: var\(--elev-2\)/);
  });
});
