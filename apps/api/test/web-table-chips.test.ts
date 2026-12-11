import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Preview check at 1440px, dark: the 12-letter table showed a sideways scrollbar because every
 * cell up to 28 characters was kept on one line, and the source chips cut long file names with
 * no ellipsis because text-overflow does nothing on a flex container's bare text.
 * The web app has no DOM test runner, so this reads the source.
 */
const answer = readFileSync(new URL("../../web/src/components/AnswerText.tsx", import.meta.url), "utf8");
const message = readFileSync(new URL("../../web/src/components/MessageView.tsx", import.meta.url), "utf8");

describe("answer tables and source chips fit their space", () => {
  it("keeps only short text cells on one line, so longer ones wrap before the table scrolls", () => {
    expect(answer).not.toMatch(/\.length <= 28 \? "nw"/);
    expect(answer).toMatch(/\.length <= 16 \? "nw"/);
  });

  it("wraps a cell only between words, never inside a code like SDE-1", () => {
    expect(answer).toMatch(/const keepHyphens = \(t: string\) => t\.replace\(\/\(\\w\)-\(\?=\\w\)\/g, "\$1\\u2011"\)/);
    expect(answer).toMatch(/text=\{numeric\[c\] \? r\[c\] \?\? "" : keepHyphens\(r\[c\] \?\? ""\)\}/);
  });

  it("puts the file name in its own span that ends in an ellipsis, and keeps the page visible", () => {
    expect(message).toMatch(/className="srcname"/);
    const css = readFileSync(new URL("../../web/src/app/globals.css", import.meta.url), "utf8");
    const i = css.indexOf("\n.srcname {");
    expect(i).toBeGreaterThan(-1);
    const r = css.slice(i, css.indexOf("}", i));
    expect(r).toMatch(/min-width: 0/);
    expect(r).toMatch(/text-overflow: ellipsis/);
    expect(r).toMatch(/overflow: hidden/);
    expect(message).toMatch(/flex-shrink: 0[^"]*">· \{w\}|style=\{sx\("color: var\(--c-6e6a64\); flex-shrink: 0"\)\}/);
  });
});
