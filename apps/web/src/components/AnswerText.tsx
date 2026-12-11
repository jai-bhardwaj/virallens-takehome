"use client";

import { Fragment, type ReactNode, useState } from "react";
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

function Inline({ text, open, onCite }: { text: string; open: number; onCite: (n: number) => void }) {
  const parts = text.split(/(\[\d+\]|\*\*[^*]+\*\*|`[^`]+`|(?<![\w*])\*[^*\s][^*]*?\*(?![\w*])|(?<!\w)_[^_\s][^_]*?_(?!\w))/g);
  // A source pill never starts a line alone or leaves its full stop on the next line:
  // the word before it and the punctuation after it wrap together with it.
  const isCite = (p: string | undefined) => !!p && /^\[\d+\]$/.test(p);
  const lead: string[] = parts.map(() => "");
  const tail: string[] = parts.map(() => "");
  for (let i = 0; i < parts.length; i++) {
    if (!isCite(parts[i])) continue;
    const before = parts[i - 1];
    if (before && !isCite(before) && !/^[*`_]/.test(before)) {
      const m = /(\S+\s*)$/.exec(before);
      if (m) {
        lead[i] = m[1];
        parts[i - 1] = before.slice(0, before.length - m[1].length);
      }
    }
    const after = parts[i + 1];
    if (after && !isCite(after) && !/^[*`_]/.test(after)) {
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
        if (!part) return null;
        const cite = /^\[(\d+)\]$/.exec(part);
        if (cite) {
          const n = Number(cite[1]);
          const pill = (
            <button type="button" className={open === n ? "pill hit on" : "pill hit"} onClick={() => onCite(n)} aria-label={`Show source ${n}`} aria-pressed={open === n}>
              {n}
            </button>
          );
          if (!lead[i] && !tail[i]) return <Fragment key={i}>{pill}</Fragment>;
          return (
            <span key={i} style={sx("white-space: nowrap")}>
              {lead[i]}
              {pill}
              {tail[i]}
            </span>
          );
        }
        // Bold and italic text is rendered through Inline again, so a citation inside it stays a source pill.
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
                    <td key={c} style={{ textAlign: align(c) }} className={numeric[c] ? "num" : (r[c] ?? "").length <= 28 ? "nw" : undefined}>
                      <Inline text={r[c] ?? ""} open={open} onCite={onCite} />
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
export function AnswerText({ text, open = 0, onCite, caret = false }: { text: string; open?: number; onCite: (n: number) => void; caret?: boolean }) {
  const blocks = parseBlocks(text);
  const last = blocks.length - 1;
  const caretEl = caret ? <span aria-hidden className="caret" /> : null;
  const lastTakesCaret = last >= 0 && (blocks[last].kind === "p" || blocks[last].kind === "list" || blocks[last].kind === "h");
  return (
    <div className="md">
      {blocks.map((b, i) => (
        <BlockView key={i} b={b} open={open} onCite={onCite} caret={i === last && lastTakesCaret ? caretEl : null} />
      ))}
      {!lastTakesCaret && caretEl}
    </div>
  );
}
