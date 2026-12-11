"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { pagesLabel, partUnit } from "@/lib/api";
import { useReveal } from "@/lib/motion";
import { ALL_DOT, dotStyle, FILE_DOT, MONO, sx } from "@/lib/sx";
import type { Message, Source } from "@/lib/types";
import { AnswerText } from "./AnswerText";
import { CheckIcon, CopyIcon, MoreIcon, RetryIcon } from "./icons";
import { PopMenu, type PopPos } from "./ui";
import { LogoLoader } from "./LogoLoader";

/** What an answer was asked about, for its "Answered from …" line. Kept per answer in the browser. */
export interface AnswerScope {
  phrase: string;
  count: string;
  kind: "all" | "folder" | "doc";
  color?: string;
}

export const scopeDot = (s: { kind: "all" | "folder" | "doc"; color?: string }) =>
  s.kind === "doc" ? FILE_DOT : s.kind === "folder" && s.color ? dotStyle(s.color) : ALL_DOT;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Splits the passage so each verified quote can be marked. Whitespace may differ between quote and passage. */
function markQuotes(excerpt: string, quotes: string[]) {
  const patterns = quotes
    .map((q) => q.trim().split(/\s+/).filter(Boolean).map(escapeRegExp).join("\\s+"))
    .filter(Boolean);
  if (!patterns.length) return [excerpt];
  return excerpt.split(new RegExp(`(${patterns.join("|")})`, "gi"));
}

/** "page 2" for a PDF, "slide 4" for a deck, "sheet 1" for a workbook; nothing for types without fixed pages. */
export const where = (s: Source) => {
  const unit = partUnit(s.documentName);
  return unit ? pagesLabel(s, unit) : "";
};

function SourceChip({ s, open, onClick }: { s: Source; open: boolean; onClick: () => void }) {
  const w = where(s);
  return (
    <button
      type="button"
      className="btn chip t13"
      onClick={onClick}
      aria-pressed={open}
      aria-label={`Show source ${s.n}: ${s.documentName}${w ? `, ${w}` : ""}`}
      style={sx(
        "max-width: min(100%, 300px); white-space: nowrap; height: 30px; display: inline-flex; align-items: center; gap: 7px; border-radius: 99px; padding: 0 12px; font-size: 12.5px; color: var(--c-1d1c1a)",
      )}
      title={`${s.documentName}${w ? ` · ${w}` : ""}`}
    >
      <span style={{ font: `500 10.5px ${MONO}`, color: "var(--c-6e6a64)", flexShrink: 0 }}>{s.n}</span>
      <span className="srcname">{s.documentName}</span>
      {w && <span style={sx("color: var(--c-6e6a64); flex-shrink: 0")}>· {w}</span>}
    </button>
  );
}

/**
 * The source card the viewer shows: number, file, page and version, whether it is an exact match or
 * only the closest passage, any newer-version note, and the passage with the quoted words marked.
 */
export function SourceDetail({ s }: { s: Source }) {
  const w = where(s);
  const parts = markQuotes(s.excerpt, s.quotes);
  const cited = s.kind === "cited";
  return (
    <div
      style={sx(
        "border: 1px solid var(--c-e7e4de); background: var(--c-ffffff); border-radius: 14px; padding: 14px 16px; box-shadow: var(--elev-1)",
      )}
    >
      <div className="t13" style={sx("display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--c-6e6a64); min-width: 0")}>
        <span style={{ ...sx("background: var(--c-17695a); color: var(--on); border-radius: 5px; padding: 1px 6px; flex: none"), font: `500 10.5px ${MONO}` }}>{s.n}</span>
        <span className="ell" title={s.documentName} style={sx("font-weight: 500; color: var(--c-1d1c1a)")}>
          {s.documentName}
        </span>
      </div>
      <div className="t13" style={sx("margin-top: 4px; font-size: 12px; color: var(--c-6e6a64)")}>
        {w ? `${w} · ` : ""}version {s.version}
      </div>
      {cited ? (
        <div
          style={sx(
            "margin-top: 10px; display: inline-flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 500; color: var(--accent-text); background: var(--c-eaf3ef); border-radius: 6px; padding: 2px 8px",
          )}
        >
          <CheckIcon size={10} />
          Exact match in the file
        </div>
      ) : (
        <div style={sx("margin-top: 10px; display: inline-flex; font-size: 11px; font-weight: 500; color: var(--c-6e6a64); background: var(--c-f4f2ee); border-radius: 6px; padding: 2px 8px")}>
          Closest passage, not an answer
        </div>
      )}
      {s.outdated && s.currentVersion && (
        <p className="t13" style={sx("margin: 10px 0 0; font-size: 12px; line-height: 1.5; color: var(--c-8a5a0b); background: var(--c-fbf3e2); border: 1px solid var(--c-f1dfb8); border-radius: 8px; padding: 6px 10px")}>
          This quote is from version {s.version}. The file is now version {s.currentVersion}, so ask again for a current answer.
        </p>
      )}
      <p
        className="t15"
        style={{
          ...sx("margin: 10px 0 0; font-size: 13px; line-height: 1.65; color: var(--c-4a4743); white-space: pre-wrap; border-left: 2px solid var(--c-17695a); padding-left: 12px"),
          borderLeftColor: cited ? "var(--c-17695a)" : "var(--c-d9d5cd)",
        }}
      >
        {parts.map((part, i) =>
          i % 2 === 1 ? (
            <mark key={i} className="qmark" style={sx("background: var(--c-fbebc3); color: var(--c-1d1c1a); border-radius: 3px; padding: 1px 2px")}>
              {part}
            </mark>
          ) : (
            <Fragment key={i}>{part}</Fragment>
          ),
        )}
      </p>
    </div>
  );
}

/** Up to four sources show as chips; more collapse to the first three and a "Show all N sources" button. */
function SourceChips({ sources, open, onOpenSource }: { sources: Source[]; open: number; onOpenSource: (n: number) => void }) {
  const [all, setAll] = useState(false);
  // A source opened from the answer text shows its chip; the chip stays after the source is
  // closed, so pressing it to close doesn't remove the button that has focus.
  const [extra, setExtra] = useState<number | null>(null);
  if (open > 0 && open !== extra && sources.findIndex((s) => s.n === open) >= 3) setExtra(open);
  const many = sources.length > 4;
  const shown = many && !all ? sources.filter((s, i) => i < 3 || s.n === open || s.n === extra) : sources;
  return (
    <>
      {shown.map((s) => (
        <SourceChip key={s.n} s={s} open={open === s.n} onClick={() => onOpenSource(s.n)} />
      ))}
      {many && (
        <button
          type="button"
          className="btn chip dashed t13"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          style={sx("height: 30px; display: inline-flex; align-items: center; border-radius: 99px; padding: 0 12px; font-size: 12.5px; font-weight: 500; color: var(--c-1d1c1a)")}
        >
          {all ? "Show fewer" : `Show all ${sources.length} sources`}
        </button>
      )}
    </>
  );
}

const NONE_DOT: Partial<Record<NonNullable<Message["status"]>, string>> = { error: "var(--c-b42318)", unverified: "var(--c-d99a1e)", no_model: "var(--c-d99a1e)" };

export function UserBubble({ text, pending }: { text: string; pending?: boolean }) {
  return (
    <div className={pending ? "msgin" : undefined} style={sx("display: flex; justify-content: flex-end")}>
      <p className="ubub">{text}</p>
    </div>
  );
}

const DAY = 86_400_000;
/** "Today 7:42 PM", "Yesterday 9:05 AM" or "Dec 9", with the full date and time for its tooltip. */
export function dayLabel(iso: string, now: Date = new Date()): { label: string; full: string } {
  const d = new Date(iso);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / DAY);
  const sameYear = d.getFullYear() === now.getFullYear();
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const label =
    days === 0 ? `Today ${time}` : days === 1 ? `Yesterday ${time}` : d.toLocaleDateString(undefined, sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
  const full = d.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return { label, full };
}

/** The answer as plain text for the clipboard: no citation numbers, no Markdown bold. */
export const plainAnswer = (text: string) =>
  text
    .replace(/[ \t]?\[\d+\]/g, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .trim();

/** The plain answer and, under it, its numbered sources with file and page. */
export const answerWithSources = (text: string, sources: Source[]) => {
  const cited = sources.filter((s) => s.kind === "cited");
  if (!cited.length) return plainAnswer(text);
  const lines = cited.map((s) => {
    const w = where(s);
    return `${s.n}. ${s.documentName}${w ? `, ${w}` : ""}`;
  });
  return `${plainAnswer(text)}\n\nSources\n${lines.join("\n")}`;
};

/**
 * Under an answer, as claude.ai and Claude Duet set it: a small pill with a hairline border and a
 * soft shadow holding Copy, Ask again and More (Copy with sources, Copy as Markdown), and the time
 * beside it. Each button does what it says; nothing here is decoration.
 */
function MsgActions({ message, onAskAgain }: { message: Message; onAskAgain?: () => void }) {
  const [copied, setCopied] = useState(false);
  const [menu, setMenu] = useState<PopPos | null>(null);
  const [lastMenu, setLastMenu] = useState<PopPos | null>(null);
  if (menu && menu !== lastMenu) setLastMenu(menu);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = (text: string) => {
    navigator.clipboard?.writeText(text).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  };
  const openMenu = (el: HTMLElement) => {
    const rc = el.getBoundingClientRect();
    // Under the button, or above it when the answer sits near the bottom of the window.
    setMenu(rc.bottom + 160 > window.innerHeight ? { up: true, left: rc.left, bottom: window.innerHeight - rc.top + 6 } : { left: rc.left, top: rc.bottom + 6 });
  };
  const when = dayLabel(message.createdAt);
  return (
    <div className={`msgact${menu ? " open" : ""}`}>
      <div className="msgpill">
        <button type="button" className="btn mact" onClick={() => copy(plainAnswer(message.content))} aria-label={copied ? "Copied" : "Copy answer"} title={copied ? "Copied" : "Copy answer"}>
          {copied ? <CheckIcon size={14} /> : <CopyIcon />}
        </button>
        {onAskAgain && (
          <button type="button" className="btn mact" onClick={onAskAgain} aria-label="Ask again" title="Ask again">
            <RetryIcon />
          </button>
        )}
        <button type="button" className="btn mact" aria-label="More actions for this answer" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => openMenu(e.currentTarget)}>
          <MoreIcon />
        </button>
      </div>
      <time className="msgtime" dateTime={message.createdAt} title={when.full} suppressHydrationWarning>
        {when.label}
      </time>
      <span className="srOnly" aria-live="polite">
        {copied ? "Copied" : ""}
      </span>
      <PopMenu
        open={!!menu}
        pos={menu ?? lastMenu}
        title="Answer"
        onClose={() => setMenu(null)}
        items={[
          { label: "Copy answer", icon: "copy", onSelect: () => copy(plainAnswer(message.content)) },
          { label: "Copy with sources", icon: "copy", onSelect: () => copy(answerWithSources(message.content, message.sources)) },
          { label: "Copy as Markdown", icon: "copy", onSelect: () => copy(message.content.trim()) },
        ]}
      />
    </div>
  );
}

/** "Now asking the Legal folder": shown in the thread when the scope changes. */
export function ScopeDivider({ text, dot }: { text: string; dot: React.CSSProperties }) {
  return (
    <div className="fade t13" style={sx("display: flex; align-items: center; gap: 12px; font-size: 12px; color: var(--c-6e6a64)")}>
      <span style={sx("flex: 1; height: 1px; background: var(--c-e7e4de)")} />
      <span style={dot} />
      {text}
      <span style={sx("flex: 1; height: 1px; background: var(--c-e7e4de)")} />
    </div>
  );
}

/** The line before an answer arrives: the logo loader and a shimmering stage. */
export function Thinking({ text }: { text: string }) {
  return (
    <div className="msgin" role="status" aria-live="polite" style={sx("display: flex; align-items: center; gap: 10px")}>
      <LogoLoader size={16} />
      <span className="shim t13" style={sx("font-size: 13.5px")}>
        {text}
      </span>
    </div>
  );
}

interface Props {
  message: Message;
  /** True only for an answer that just arrived: its verified text is revealed with a caret. */
  fresh?: boolean;
  scope?: AnswerScope;
  /** The number of this answer's source the viewer shows, 0 for none. */
  open: number;
  onOpenSource: (n: number) => void;
  /** Plays the seal's glow (the first verified answer). */
  glow?: boolean;
  onAskAgain?: () => void;
  onRevealed?: () => void;
  /** The newest answer in the chat: on touch screens only its actions show. */
  latest?: boolean;
}

/** One assistant message: a sourced answer, or a short "not found / declined" line with any closest passages. */
export function MessageView({ message, fresh = false, scope, open, onOpenSource, glow, onAskAgain, onRevealed, latest = false }: Props) {
  const reveal = useReveal(message.content, fresh && message.role === "assistant");
  const revealedRef = useRef(false);
  // The thread (AppView) keeps the newest text in view while the person is at the bottom; nothing
  // here scrolls, so a person who has scrolled up to read is never pulled back down.
  useEffect(() => {
    if (!fresh || !reveal.done || revealedRef.current) return;
    revealedRef.current = true;
    onRevealed?.();
  }, [fresh, reveal.done, onRevealed]);
  // Only a message that just arrived rises in; a chat opened from History shows at once.
  const enter = fresh ? "msgin" : undefined;

  if (message.role === "user") return <UserBubble text={message.content} pending={message.id === "pending"} />;

  const cited = message.sources.filter((s) => s.kind === "cited");
  const related = message.sources.filter((s) => s.kind === "related");
  const isAnswer = (message.status === "answered" || message.status === "partial") && cited.length > 0;

  const shell = `amsg${latest ? " latest" : ""}${enter ? ` ${enter}` : ""}`;
  const actions = reveal.done ? <MsgActions message={message} onAskAgain={onAskAgain} /> : null;

  if (!isAnswer) {
    return (
      <div className={shell}>
        <div className="arow">
          <div className="abub">
            <div style={sx("display: flex; gap: 10px; align-items: flex-start; color: var(--c-4a4743)")}>
              <span style={{ ...sx("width: 7px; height: 7px; border-radius: 9px; background: var(--c-b8b2a8); margin-top: 8px; flex: none"), background: (message.status && NONE_DOT[message.status]) || "var(--c-b8b2a8)" }} />
              <p style={sx("margin: 0; white-space: pre-wrap")}>{message.content}</p>
            </div>
            {related.length > 0 && (
              <div style={sx("margin: 12px 0 0 17px")}>
                <div style={sx("display: flex; flex-wrap: wrap; align-items: center; gap: 8px")}>
                  <span className="t13" style={sx("font-size: 12px; color: var(--c-6e6a64); margin-right: 4px")}>
                    Closest passages
                  </span>
                  {related.map((s) => (
                    <SourceChip key={s.n} s={s} open={open === s.n} onClick={() => onOpenSource(s.n)} />
                  ))}
                </div>
              </div>
            )}
          </div>
          {actions}
        </div>
      </div>
    );
  }

  const quotes = cited.reduce((sum, s) => sum + s.quotes.length, 0);
  const outdated = cited.find((s) => s.outdated && s.currentVersion);
  const partial = message.status === "partial";
  return (
    <div className={shell}>
      {scope && (
        <div className="ctxchip t13">
          <span style={scopeDot(scope)} />
          <span>Answered from {scope.phrase}</span>
          <span style={sx("color: var(--c-6e6a64)")}>· {scope.count}</span>
        </div>
      )}
      <div className="arow">
        <div className="abub">
          {outdated && (
            <div
              className="t13"
              style={sx(
                "margin-bottom: 10px; display: flex; gap: 10px; align-items: center; font-size: 12.5px; color: var(--c-8a5a0b); background: var(--c-fbf3e2); border: 1px solid var(--c-f1dfb8); border-radius: 10px; padding: 7px 8px 7px 12px",
              )}
            >
              From version {outdated.version}. This document is now version {outdated.currentVersion}.
              {onAskAgain && (
                <button
                  type="button"
                  className="btn"
                  onClick={onAskAgain}
                  style={sx("margin-left: auto; height: 26px; flex: none; border: 1px solid var(--c-e9d3a3); background: var(--c-ffffff); border-radius: 7px; padding: 0 10px; font-size: 12px; color: var(--c-1d1c1a)")}
                >
                  Ask again
                </button>
              )}
            </div>
          )}
          <AnswerText text={reveal.text} open={open} onCite={onOpenSource} caret={!reveal.done} sources={cited} />
          {reveal.done && (
            <div className={enter} style={sx("margin-top: 12px")}>
              {/* A fresh answer's badge and source chips come in one after another, left to right. */}
              <div className={fresh ? "stgl chipsin" : undefined} style={sx("display: flex; flex-wrap: wrap; align-items: center; gap: 8px")}>
                <span
                  className={glow ? "glow t13" : "t13"}
                  style={sx(
                    partial
                      ? "display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 500; color: var(--c-8a5a0b); margin-right: 4px; padding: 3px 10px 3px 6px; border: 1px solid var(--c-f1dfb8); background: var(--c-fbf3e2); border-radius: 99px"
                      : "display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 500; color: var(--accent-text); margin-right: 4px; padding: 3px 10px 3px 6px; border: 1px solid var(--c-bfd9cf); background: var(--c-eaf3ef); border-radius: 99px",
                  )}
                >
                  <CheckIcon />
                  {partial
                    ? `Partial · your documents cover part of this · ${quotes} quote${quotes === 1 ? "" : "s"} matched`
                    : `Sourced · ${quotes} quote${quotes === 1 ? "" : "s"} matched word for word`}
                </span>
                <SourceChips sources={cited} open={open} onOpenSource={onOpenSource} />
              </div>
            </div>
          )}
        </div>
        {actions}
      </div>
    </div>
  );
}
