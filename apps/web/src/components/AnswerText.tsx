"use client";

import { createContext, Fragment, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { pagesLabel, partUnit } from "@/lib/api";
import type { Source } from "@/lib/types";
import { MONO, sx } from "@/lib/sx";

/**
 * Renders an answer's Markdown: paragraphs, headings, bullet and numbered lists, tables,
 * code blocks, **bold**, *italic*, `code` and [n] citation pills. The model's text only
 * ever becomes React text nodes; no HTML from the model is injected.
 */

type Align = "left" | "right" | "center";
type Block =
  | { kind: "p"; lines: string[] }
  | { kind: "h"; level: number; text: string }
  | { kind: "list"; ordered: boolean; start: number; items: string[] }
  | { kind: "table"; head: string[] | null; align: Align[]; rows: string[][] }
  | { kind: "code"; text: string };

const BULLET = /^\s*[-*•]\s+/;
const NUMBER = /^\s*(\d+)[.)]\s+/;
const HEADING = /^\s*(#{1,6})\s+(.*)$/;
const FENCE = /^\s*```/;
const SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const pipes = (l: string) => (l.match(/\|/g) ?? []).length;

/** Splits a table row into trimmed cells; leading and trailing pipes are optional. */
function cells(line: string): string[] {
  let t = line.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|") && !t.endsWith("\\|")) t = t.slice(0, -1);
  // A pipe that is escaped (\|) or inside `code` is part of the cell, not a border.
  const out: string[] = [];
  let cell = "";
  let inCode = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === "\\" && t[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (ch === "`") {
      inCode = !inCode;
      cell += ch;
    } else if (ch === "|" && !inCode) {
      out.push(cell.trim());
      cell = "";
    } else cell += ch;
  }
  out.push(cell.trim());
  return out;
}

function alignOf(sep: string): Align[] {
  return cells(sep).map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "left"));
}

export function parseBlocks(text: string): Block[] {
  const lines = text.split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (FENCE.test(line)) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i])) body.push(lines[i++]);
      i++;
      blocks.push({ kind: "code", text: body.join("\n") });
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      blocks.push({ kind: "h", level: h[1].length, text: h[2].trim() });
      i++;
      continue;
    }
    // A table: a row with "|" followed by a separator row, then rows until a line without "|".
    if (line.includes("|") && i + 1 < lines.length && SEPARATOR.test(lines[i + 1])) {
      const head = cells(line);
      const align = alignOf(lines[i + 1]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(cells(lines[i++]));
      blocks.push({ kind: "table", head, align, rows });
      continue;
    }
    // Rows written without a header ("a | b | c" on two or more lines) still read best as a table.
    if (pipes(line) >= 2 && i + 1 < lines.length && pipes(lines[i + 1]) >= 2) {
      const rows: string[][] = [];
      while (i < lines.length && pipes(lines[i]) >= 2) rows.push(cells(lines[i++]));
      blocks.push({ kind: "table", head: null, align: [], rows });
      continue;
    }
    if (BULLET.test(line) || NUMBER.test(line)) {
      const ordered = !BULLET.test(line);
      const start = ordered ? Number(NUMBER.exec(line)![1]) : 1;
      const items: string[] = [];
      while (i < lines.length && lines[i].trim() && (ordered ? NUMBER.test(lines[i]) : BULLET.test(lines[i]))) {
        items.push(lines[i].replace(ordered ? NUMBER : BULLET, ""));
        i++;
        // A wrapped item's next line belongs to it.
        while (i < lines.length && lines[i].trim() && /^\s{2,}\S/.test(lines[i]) && !BULLET.test(lines[i]) && !NUMBER.test(lines[i])) {
          items[items.length - 1] += ` ${lines[i].trim()}`;
          i++;
        }
      }
      blocks.push({ kind: "list", ordered, start, items });
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !FENCE.test(lines[i]) &&
      !HEADING.test(lines[i]) &&
      !BULLET.test(lines[i]) &&
      !NUMBER.test(lines[i]) &&
      !(lines[i].includes("|") && i + 1 < lines.length && SEPARATOR.test(lines[i + 1]))
    ) {
      para.push(lines[i++]);
    }
    if (para.length) blocks.push({ kind: "p", lines: para });
    else i++;
  }
  return blocks;
}

/** The answer's sources, for the preview a citation shows on hover. Set by AnswerText. */
const CiteContext = createContext<{ sources: Source[]; show: (ns: number[], el: HTMLElement) => void; hide: () => void }>({
  sources: [],
  show: () => {},
  hide: () => {},
});

/**
 * One citation, set the way NotebookLM sets them: a small quiet number raised a little off the
 * line, in a neutral fill. Citations side by side ("[1][19]") are one badge ("1, 19"; "1 +2" for
 * more), and a source already cited earlier in the same sentence isn't repeated. Hover or focus
 * shows the file and the quoted words; a click opens the source at the passage.
 */
function CiteBadge({ ns, open, onCite }: { ns: number[]; open: number; onCite: (n: number) => void }) {
  const { show, hide } = useContext(CiteContext);
  const label = ns.length <= 2 ? ns.join(", ") : `${ns[0]} +${ns.length - 1}`;
  const on = ns.includes(open);
  return (
    <button
      type="button"
      className={on ? "cite hit on" : "cite hit"}
      onClick={() => onCite(on ? open : ns[0])}
      onMouseEnter={(e) => show(ns, e.currentTarget)}
      onMouseLeave={hide}
      onFocus={(e) => show(ns, e.currentTarget)}
      onBlur={hide}
      aria-label={ns.length === 1 ? `Show source ${ns[0]}` : `Show sources ${ns.join(", ")}`}
      aria-pressed={on}
    >
      {label}
    </button>
  );
}

const CITE_RUN = /^(?:\[\d+\]\s*)+$/;

function Inline({ text, open, onCite }: { text: string; open: number; onCite: (n: number) => void }) {
  const raw = text.split(/((?:\[\d+\]\s*)*\[\d+\]|\*\*[^*]+\*\*|`[^`]+`|(?<![\w*])\*[^*\s][^*]*?\*(?![\w*])|(?<!\w)_[^_\s][^_]*?_(?!\w))/g);
  // A run of citations becomes one group; a source already cited earlier in the sentence is dropped.
  const parts: string[] = [];
  const groups: (number[] | null)[] = [];
  let seen = new Set<number>();
  for (const part of raw) {
    if (part && CITE_RUN.test(part.trim()) && /\[\d+\]/.test(part)) {
      const ns = [...new Set([...part.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])))].filter((n) => !seen.has(n));
      for (const n of ns) seen.add(n);
      parts.push(ns.length ? part : "");
      groups.push(ns.length ? ns : null);
      continue;
    }
    if (part && /[.!?](?:\s|$)/.test(part)) seen = new Set();
    parts.push(part);
    groups.push(null);
  }
  // A citation never starts a line alone or leaves its full stop on the next line:
  // the word before it and the punctuation after it wrap together with it.
  const isCite = (i: number) => !!groups[i];
  const lead: string[] = parts.map(() => "");
  const tail: string[] = parts.map(() => "");
  for (let i = 0; i < parts.length; i++) {
    if (!isCite(i)) continue;
    const before = parts[i - 1];
    if (before && !isCite(i - 1) && !/^[*`_]/.test(before)) {
      const m = /(\S+)\s*$/.exec(before);
      if (m) {
        lead[i] = m[1];
        parts[i - 1] = before.slice(0, m.index);
      }
    }
    const after = parts[i + 1];
    if (after && !isCite(i + 1) && !/^[*`_]/.test(after)) {
      const m = /^[.,;:!?)\]]+/.exec(after);
      if (m) {
        tail[i] = m[0];
        parts[i + 1] = after.slice(m[0].length);
      }
    }
  }
  return (
    <>
      {parts.map((part, i) => {
        const ns = groups[i];
        if (ns) {
          const badge = <CiteBadge ns={ns} open={open} onCite={onCite} />;
          return (
            <span key={i} style={sx("white-space: nowrap")}>
              {lead[i]}
              {badge}
              {tail[i]}
            </span>
          );
        }
        if (!part) return null;
        // Bold and italic text is rendered through Inline again, so a citation inside it stays a badge.
        if (part.length > 4 && part.startsWith("**") && part.endsWith("**"))
          return (
            <strong key={i} style={sx("font-weight: 600")}>
              <Inline text={part.slice(2, -2)} open={open} onCite={onCite} />
            </strong>
          );
        if (part.length > 2 && part.startsWith("`") && part.endsWith("`")) return <code key={i} className="md-code">{part.slice(1, -1)}</code>;
        if (part.length > 2 && ((part.startsWith("*") && part.endsWith("*")) || (part.startsWith("_") && part.endsWith("_")))) return (
            <em key={i}>
              <Inline text={part.slice(1, -1)} open={open} onCite={onCite} />
            </em>
          );
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}

/** The hover preview: each cited file, its page, and the first quoted words, under the badge. */
function CitePreview({ at, sources }: { at: { ns: number[]; rect: DOMRect } | null; sources: Source[] }) {
  if (!at || typeof document === "undefined") return null;
  const items = at.ns.map((n) => sources.find((s) => s.n === n)).filter((s): s is Source => !!s);
  if (!items.length) return null;
  const width = 320;
  const left = Math.max(8, Math.min(window.innerWidth - width - 8, at.rect.left - 12));
  const below = at.rect.bottom + 8 + 160 < window.innerHeight;
  const style: React.CSSProperties = below ? { left, top: at.rect.bottom + 8, width } : { left, bottom: window.innerHeight - at.rect.top + 8, width };
  return createPortal(
    <div className="citepop" role="tooltip" style={style}>
      {items.map((s) => {
        const q = s.quotes[0] ?? "";
        return (
          <div key={s.n} className="citepop-item">
            <div className="citepop-head">
              <span className="citepop-n">{s.n}</span>
              <span className="ell">{s.documentName}</span>
              {partUnit(s.documentName) ? <span className="citepop-page">· {pagesLabel(s, partUnit(s.documentName)!)}</span> : null}
            </div>
            {q && <p className="citepop-q">“{q.length > 160 ? `${q.slice(0, 157)}…` : q}”</p>}
          </div>
        );
      })}
    </div>,
    document.body,
  );
}

/** Numbers and amounts line up on the right, like a spreadsheet. */
const NUMERIC = /^[\s(]*(?:[A-Z]{3}|[₹$€£])?\s?[-+]?[\d][\d,.\s]*(?:%|\s?(?:LPA|lakh|crore|k|m))?[)\s]*(?:\[\d+\])*$/i;

function CodeBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="md-pre">
      <button
        type="button"
        className="btn md-copy"
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1400);
          });
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
      <pre style={{ margin: 0, overflowX: "auto", font: `12.5px/1.6 ${MONO}` }}>
        <code>{text}</code>
      </pre>
    </div>
  );
}

function BlockView({ b, open, onCite, caret }: { b: Block; open: number; onCite: (n: number) => void; caret: ReactNode }) {
  switch (b.kind) {
    case "h": {
      const Tag = b.level <= 2 ? "h3" : "h4";
      return (
        <Tag className="md-h">
          <Inline text={b.text} open={open} onCite={onCite} />
          {caret}
        </Tag>
      );
    }
    case "list": {
      const Tag = b.ordered ? "ol" : "ul";
      return (
        <Tag className={b.ordered ? "md-list md-ol" : "md-list"} start={b.ordered ? b.start : undefined}>
          {b.items.map((item, i) => (
            <li key={i}>
              <Inline text={item} open={open} onCite={onCite} />
              {i === b.items.length - 1 && caret}
            </li>
          ))}
        </Tag>
      );
    }
    case "table": {
      const cols = Math.max(b.head?.length ?? 0, ...b.rows.map((r) => r.length));
      const numeric = Array.from({ length: cols }, (_, c) => {
        const vals = b.rows.map((r) => r[c] ?? "").filter((v) => v && !/^not stated$/i.test(v));
        return vals.length > 0 && vals.every((v) => NUMERIC.test(v));
      });
      // A non-breaking hyphen (U+2011) keeps codes like "SDE-1" whole, so a cell wraps only between words.
      const keepHyphens = (t: string) => t.replace(/(\w)-(?=\w)/g, "$1\u2011");
      const align = (c: number): Align => b.align[c] && b.align[c] !== "left" ? b.align[c] : numeric[c] ? "right" : "left";
      return (
        <div className="md-table" role="region" aria-label="Table" tabIndex={0}>
          <table>
            {b.head && (
              <thead>
                <tr>
                  {Array.from({ length: cols }, (_, c) => (
                    <th key={c} style={{ textAlign: align(c) }}>
                      <Inline text={b.head![c] ?? ""} open={open} onCite={onCite} />
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {b.rows.map((r, ri) => (
                <tr key={ri}>
                  {Array.from({ length: cols }, (_, c) => (
                    <td key={c} style={{ textAlign: align(c) }} className={numeric[c] ? "num" : (r[c] ?? "").length <= 16 ? "nw" : undefined}>
                      <Inline text={numeric[c] ? r[c] ?? "" : keepHyphens(r[c] ?? "")} open={open} onCite={onCite} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case "code":
      return <CodeBlock text={b.text} />;
    case "p":
      return (
        <p className="md-p">
          {b.lines.map((l, i) => (
            <Fragment key={i}>
              {i > 0 && <br />}
              <Inline text={l} open={open} onCite={onCite} />
            </Fragment>
          ))}
          {caret}
        </p>
      );
  }
}

/** The answer's text, as the prototype sets it (15 px, 1.7), in Markdown. */
export function AnswerText({
  text,
  open = 0,
  onCite,
  caret = false,
  sources = [],
}: {
  text: string;
  open?: number;
  onCite: (n: number) => void;
  caret?: boolean;
  /** The answer's cited sources, for the preview on hover. */
  sources?: Source[];
}) {
  const blocks = parseBlocks(text);
  const last = blocks.length - 1;
  const caretEl = caret ? <span aria-hidden className="caret" /> : null;
  const lastTakesCaret = last >= 0 && (blocks[last].kind === "p" || blocks[last].kind === "list" || blocks[last].kind === "h");
  const [at, setAt] = useState<{ ns: number[]; rect: DOMRect } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cite = useMemo(
    () => ({
      sources,
      show: (ns: number[], el: HTMLElement) => {
        clearTimeout(timer.current);
        const rect = el.getBoundingClientRect();
        timer.current = setTimeout(() => setAt({ ns, rect }), 120);
      },
      hide: () => {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setAt(null), 80);
      },
    }),
    [sources],
  );
  useEffect(() => () => clearTimeout(timer.current), []);
  // A scroll moves the badge away from its preview, so the preview closes.
  useEffect(() => {
    if (!at) return;
    const close = () => setAt(null);
    window.addEventListener("scroll", close, true);
    return () => window.removeEventListener("scroll", close, true);
  }, [at]);
  return (
    <CiteContext.Provider value={cite}>
      <div className="md">
        {blocks.map((b, i) => (
          <BlockView key={i} b={b} open={open} onCite={onCite} caret={i === last && lastTakesCaret ? caretEl : null} />
        ))}
        {!lastTakesCaret && caretEl}
      </div>
      <CitePreview at={at} sources={sources} />
    </CiteContext.Provider>
  );
}
