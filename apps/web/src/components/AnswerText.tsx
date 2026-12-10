"use client";

import { Fragment } from "react";

/** Renders **bold** and [n] citation markers. Plain React nodes only: no HTML from the server is ever injected. */
function Inline({ text, onCite }: { text: string; onCite: (n: number) => void }) {
  const parts = text.split(/(\*\*[^*]+\*\*|\[\d+\])/g);
  return (
    <>
      {parts.map((part, i) => {
        const cite = /^\[(\d+)\]$/.exec(part);
        if (cite) {
          const n = Number(cite[1]);
          return (
            <button
              key={i}
              type="button"
              onClick={() => onCite(n)}
              className="mx-0.5 inline-flex h-[18px] min-w-[18px] -translate-y-0.5 items-center justify-center rounded-md bg-indigo-100 px-1 align-middle text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-600 hover:text-white"
              aria-label={`Show source ${n}`}
            >
              {n}
            </button>
          );
        }
        if (part.startsWith("**") && part.endsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}

/** Minimal block formatting: paragraphs, "- " bullets and "1. " numbered items. */
export function AnswerText({ text, onCite }: { text: string; onCite: (n: number) => void }) {
  const blocks = text.split(/\n{2,}/);
  return (
    <div className="space-y-2 text-sm leading-relaxed">
      {blocks.map((block, bi) => {
        const lines = block.split("\n").filter((l) => l.trim());
        const bullets = lines.every((l) => /^\s*[-*•]\s+/.test(l));
        const numbered = lines.every((l) => /^\s*\d+[.)]\s+/.test(l));
        if (lines.length && (bullets || numbered)) {
          const Tag = numbered ? "ol" : "ul";
          return (
            <Tag key={bi} className={`${numbered ? "list-decimal" : "list-disc"} space-y-1 pl-5`}>
              {lines.map((l, li) => (
                <li key={li}>
                  <Inline text={l.replace(/^\s*([-*•]|\d+[.)])\s+/, "")} onCite={onCite} />
                </li>
              ))}
            </Tag>
          );
        }
        return (
          <p key={bi} className="whitespace-pre-line">
            <Inline text={block} onCite={onCite} />
          </p>
        );
      })}
    </div>
  );
}
