"use client";

import { MONO, sx } from "@/lib/sx";
import type { SlashCommand } from "@/lib/slash";

export const SLASH_LIST_ID = "slash-commands";

/**
 * The menu that opens over the ask box when a question starts with "/". The ask box keeps focus:
 * arrow keys move the highlight (aria-activedescendant), Enter or Tab picks, Escape closes. It is
 * a popover above the ask box on phones too, because the keyboard is up.
 */
export function SlashMenu({
  open,
  commands,
  active,
  onHover,
  onPick,
}: {
  open: boolean;
  commands: SlashCommand[];
  active: number;
  onHover: (i: number) => void;
  onPick: (c: SlashCommand) => void;
}) {
  return (
    <div className={`slash${open ? " on" : ""}`} aria-hidden={!open} inert={!open}>
      <div style={sx("padding: 6px 8px 4px; font-size: 11.5px; color: var(--c-6e6a64)")}>Commands</div>
      <div id={SLASH_LIST_ID} role="listbox" aria-label="Commands">
        {commands.map((c, i) => (
          <div
            key={c.name}
            id={`slash-${c.name}`}
            role="option"
            aria-selected={i === active}
            className={`slashrow${i === active ? " on" : ""}`}
            style={{ "--i": i } as React.CSSProperties}
            onPointerMove={() => onHover(i)}
            // Keep focus in the ask box.
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => onPick(c)}
          >
            <span style={{ font: `500 12px ${MONO}`, color: "var(--c-6e6a64)", width: 82, flex: "none" }}>/{c.name}</span>
            <span style={sx("min-width: 0; flex: 1; display: flex; flex-direction: column")}>
              <span className="ell" style={sx("font-size: 13px; color: var(--c-1d1c1a)")}>
                {c.label}
              </span>
              <span className="ell" style={sx("font-size: 12px; color: var(--c-6e6a64)")}>
                {c.hint}
              </span>
            </span>
          </div>
        ))}
        {!commands.length && <div style={sx("padding: 8px; font-size: 13px; color: var(--c-6e6a64)")}>No command by that name. Keep typing to ask it as a question.</div>}
      </div>
      <div style={sx("margin-top: 4px; padding: 7px 8px 4px; border-top: 1px solid var(--c-e7e4de); font-size: 11.5px; color: var(--c-6e6a64)")}>
        Commands write the question for you. Answers still come only from your documents.
      </div>
    </div>
  );
}
