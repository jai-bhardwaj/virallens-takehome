import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard for motion Sujal could not see on the preview: the Files panel's parts only came in once,
 * on first load, and never when the panel was opened with its toggle, and the chat had no entrance.
 * The web app has no DOM test runner, so this reads the source.
 */
const css = readFileSync(new URL("../../web/src/app/globals.css", import.meta.url), "utf8");
const app = readFileSync(new URL("../../web/src/components/AppView.tsx", import.meta.url), "utf8");
const hist = readFileSync(new URL("../../web/src/components/HistoryMenu.tsx", import.meta.url), "utf8");
const side = readFileSync(new URL("../../web/src/components/Sidebar.tsx", import.meta.url), "utf8");

describe("motion inside the Files panel and the chat", () => {
  it("replays the panel's top-to-bottom entrance on every desktop open", () => {
    expect(css).toMatch(/\.side:not\(\.shut\) \.stg \{[^}]*animation: stgin/);
    expect(css).toMatch(/\.side:not\(\.shut\) \.stgl > \* \{[^}]*animation: stgin/);
    // No rule plays it on a closed panel, or it would finish while hidden and not replay.
    expect(css).not.toMatch(/\n {2}\.side \.stg \{/);
  });

  it("fades the panel's parts out fast when it closes", () => {
    expect(css).toMatch(/\.side\.shut \.stg,\s*\.side\.shut \.stgl > \* \{[^}]*opacity: 0;[^}]*var\(--dur-pop-out\)/);
  });

  it("lets the New folder row fade too (an inline opacity would hold it on screen)", () => {
    expect(side).not.toMatch(/fontSize: 13, opacity: atLimit/);
  });

  it("opens and closes the panel and the chat beside it with no bounce", () => {
    // Sujal: "remove the bounce effect from the main chat opening and closing of sidebar".
    // The width and the chat's margin share one ease-out curve and duration, and neither uses the spring.
    expect(css).toMatch(/\n\.side \{[^}]*transition: width var\(--dur-side\) var\(--ease-ios\)/);
    expect(css).toMatch(/\n\.panel \{[^}]*transition: margin-left var\(--dur-side\) var\(--ease-ios\)/);
    const side = css.slice(css.indexOf("\n.side {"), css.indexOf("}", css.indexOf("\n.side {")));
    const panel = css.slice(css.indexOf("\n.panel {"), css.indexOf("}", css.indexOf("\n.panel {")));
    expect(side + panel).not.toMatch(/--spring/);
    // ease-ios ends at exactly 1 and never passes it.
    expect(css).toMatch(/--ease-ios: cubic-bezier\(0\.32, 0\.72, 0, 1\)/);
  });

  it("moves far enough to see", () => {
    expect(css).toMatch(/@keyframes stgin \{\s*from \{[^}]*translateY\(calc\(-12px \* var\(--move\)\)\)/);
  });

  it("brings a chat's messages in only while the chat opens", () => {
    expect(app).toMatch(/className=\{opening \? "tbody topen" : "tbody"\}/);
    expect(css).toMatch(/\.tbody\.topen > \* \{[^}]*animation: tin/);
    // Not on every message, or a question's bubble would rise twice when its answer lands.
    expect(css).not.toMatch(/\n\.tbody > \* \{/);
  });

  it("brings History's chats in top to bottom when it opens", () => {
    expect(css).toMatch(/\.pop\.hist\.on \.crow \{[^}]*animation: stgin/);
    expect(css).toMatch(/\.pop\.hist\.on \.crow \{[^}]*animation-delay: calc\(var\(--i, 0\) \* 25ms\)/);
    // The order runs across the day groups, not from zero in each group.
    expect(hist).toMatch(/groups\.flatMap\(\(g\) => g\.items\)/);
  });
});
