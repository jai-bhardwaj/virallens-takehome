"use client";

import { Fragment } from "react";
import { sx } from "@/lib/sx";

/** Renders **bold** and [n] citation pills. Plain React text nodes only: no HTML from the model is ever injected. */
function Inline({ text, open, onCite }: { text: string; open: number; onCite: (n: number) => void }) {
  const parts = text.split(/(\*\*[^*]+\*\*|\[\d+\])/g);
  return (
    <>
      {parts.map((part, i) => {
        const cite = /^\[(\d+)\]$/.exec(part);
        if (cite) {
          const n = Number(cite[1]);
          return (
            <button key={i} type="button" className={open === n ? "pill on" : "pill"} onClick={() => onCite(n)} aria-label={`Show source ${n}`} aria-pressed={open === n}>
              {n}
            </button>
          );
        }
        if (part.startsWith("**") && part.endsWith("**")) {
          return (
            <strong key={i} style={sx("font-weight: 600")}>
              {part.slice(2, -2)}
            </strong>
          );
        }
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}

const TEXT = "margin: 0; font-size: 15px; line-height: 1.7; color: #1D1C1A; white-space: pre-wrap";

/** The answer's text, as the prototype sets it (15 px, 1.7), with paragraphs, "- " bullets and "1. " lists. */
export function AnswerText({ text, open = 0, onCite, caret = false }: { text: string; open?: number; onCite: (n: number) => void; caret?: boolean }) {
  const blocks = text.split(/\n{2,}/);
  const last = blocks.length - 1;
  const caretEl = caret ? <span aria-hidden className="caret" /> : null;
  return (
    <div style={sx("display: flex; flex-direction: column; gap: 10px")}>
      {blocks.map((block, bi) => {
        const lines = block.split("\n").filter((l) => l.trim());
        const bullets = lines.every((l) => /^\s*[-*•]\s+/.test(l));
        const numbered = lines.every((l) => /^\s*\d+[.)]\s+/.test(l));
        if (lines.length && (bullets || numbered)) {
          const Tag = numbered ? "ol" : "ul";
          return (
            <Tag key={bi} style={{ ...sx(TEXT), whiteSpace: "normal", paddingLeft: 22, listStyle: numbered ? "decimal" : "disc" }}>
              {lines.map((l, li) => (
                <li key={li} style={sx("margin: 2px 0")}>
                  <Inline text={l.replace(/^\s*([-*•]|\d+[.)])\s+/, "")} open={open} onCite={onCite} />
                  {bi === last && li === lines.length - 1 && caretEl}
                </li>
              ))}
            </Tag>
          );
        }
        return (
          <p key={bi} style={sx(TEXT)}>
            <Inline text={block} open={open} onCite={onCite} />
            {bi === last && caretEl}
          </p>
        );
      })}
    </div>
  );
}
