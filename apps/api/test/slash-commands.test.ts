import { describe, expect, it } from "vitest";
import { matchCommands, SLASH_COMMANDS, slashQuery } from "../../web/src/lib/slash";

describe("slash commands in the ask box", () => {
  it("opens only while the ask box holds a slash and no space yet", () => {
    expect(slashQuery("/")).toBe("");
    expect(slashQuery("/Co")).toBe("co");
    expect(slashQuery("/compare these")).toBeNull();
    expect(slashQuery("what is /quote")).toBeNull();
    expect(slashQuery("")).toBeNull();
  });

  it("filters by the command name or a word of its label", () => {
    expect(matchCommands("").length).toBe(SLASH_COMMANDS.length);
    expect(matchCommands("co").map((c) => c.name)).toEqual(["compare"]);
    expect(matchCommands("dead").map((c) => c.name)).toEqual(["dates"]);
    expect(matchCommands("zzz")).toEqual([]);
  });

  it("only ever writes a plain question or opens the scope menu, so answers take the normal checked path", () => {
    for (const c of SLASH_COMMANDS) {
      if (c.action.kind === "fill") {
        expect(c.action.text.startsWith("/")).toBe(false);
        expect(c.action.text.length).toBeGreaterThan(10);
      } else expect(c.action.kind).toBe("scope");
    }
  });
});
