"use client";

import { Fragment, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { pagesLabel } from "@/lib/api";
import { reducedMotionNow, useReveal } from "@/lib/motion";
import { ALL_DOT, dotStyle, FILE_DOT, MONO, sx } from "@/lib/sx";
import type { Message, Source } from "@/lib/types";
import { AnswerText } from "./AnswerText";
import { CheckIcon, CloseIcon } from "./icons";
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

const where = (s: Source) => (s.documentName.toLowerCase().endsWith(".pdf") ? pagesLabel(s) : "");

function SourceChip({ s, open, onClick }: { s: Source; open: boolean; onClick: () => void }) {
  const w = where(s);
  return (
    <button
      type="button"
      className="btn chip"
      onClick={onClick}
      aria-expanded={open}
      style={sx(
        `max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; height: 30px; display: inline-flex; align-items: center; gap: 7px; border-radius: 99px; padding: 0 12px; font-size: 12.5px; color: #1D1C1A; border: 1px solid ${open ? "#17695A" : "#E7E4DE"}; background: ${open ? "#fff" : "#FAF9F6"}`,
      )}
    >
      <span style={{ font: `500 10.5px ${MONO}`, color: "#6E6A64" }}>{s.n}</span>
      {s.documentName}
      {w && <span style={sx("color: #6E6A64")}>· {w}</span>}
    </button>
  );
}

function SourceCard({ s, open, onClose, phone }: { s: Source; open: boolean; onClose: () => void; phone: boolean }) {
  const w = where(s);
  const parts = markQuotes(s.excerpt, s.quotes);
  const card = (
    <div className={open ? "exp on" : "exp"} aria-hidden={!open} inert={!open}>
      <div>
        <div
          style={sx(
            "margin-top: 12px; border: 1px solid #E7E4DE; background: #fff; border-radius: 14px; padding: 14px 16px; box-shadow: 0 1px 2px rgba(29,28,26,.04), 0 -12px 40px -24px rgba(29,28,26,.25)",
          )}
        >
          <span className="grab" aria-hidden />
          <div style={sx("display: flex; align-items: center; gap: 8px; font-size: 12px; color: #6E6A64; min-width: 0")}>
            <span style={{ ...sx("background: #17695A; color: #fff; border-radius: 5px; padding: 1px 6px; flex: none"), font: `500 10.5px ${MONO}` }}>{s.n}</span>
            <span className="ell" style={sx("font-weight: 500; color: #1D1C1A")}>
              {s.documentName}
            </span>
            {w && <span style={sx("flex: none")}>{w}</span>}
            <span style={sx("flex: none")}>· version {s.version}</span>
            <button
              type="button"
              className="btn tap"
              onClick={onClose}
              aria-label="Close source"
              style={sx(
                "margin-left: auto; width: 28px; height: 28px; flex: none; border: 0; background: transparent; border-radius: 8px; color: #6E6A64; display: inline-flex; align-items: center; justify-content: center",
              )}
            >
              <CloseIcon />
            </button>
          </div>
          {s.kind === "cited" ? (
            <div
              style={sx(
                "margin-top: 10px; display: inline-flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 500; color: #17695A; background: #EAF3EF; border-radius: 6px; padding: 2px 8px",
              )}
            >
              <CheckIcon size={10} />
              Exact match in the file
            </div>
          ) : (
            <div style={sx("margin-top: 10px; display: inline-flex; font-size: 11px; font-weight: 500; color: #6E6A64; background: #F4F2EE; border-radius: 6px; padding: 2px 8px")}>
              Closest passage, not an answer
            </div>
          )}
          <p
            style={{
              ...sx("margin: 8px 0 0; font-size: 13px; line-height: 1.65; color: #4A4743; white-space: pre-wrap; border-left: 2px solid #17695A; padding-left: 12px"),
              borderLeftColor: s.kind === "cited" ? "#17695A" : "#D9D5CD",
            }}
          >
            {parts.map((part, i) =>
              i % 2 === 1 ? (
                <mark key={i} style={sx("background: #FBEBC3; color: #1D1C1A; border-radius: 3px; padding: 1px 2px")}>
                  {part}
                </mark>
              ) : (
                <Fragment key={i}>{part}</Fragment>
              ),
            )}
          </p>
        </div>
      </div>
    </div>
  );
  // On phones the card is a bottom sheet (position: fixed). Render it at the end of <body> so no
  // ancestor's transform, opacity or overflow can trap it under the messages that follow.
  return phone && typeof document !== "undefined" ? createPortal(card, document.body) : card;
}

/** Chips for each source, then the open one's card. */
function Sources({ sources, open, onToggle, phone }: { sources: Source[]; open: number; onToggle: (n: number) => void; phone: boolean }) {
  return (
    <>
      {sources.map((s) => (
        <SourceCard key={`card-${s.n}`} s={s} open={open === s.n} onClose={() => onToggle(s.n)} phone={phone} />
      ))}
    </>
  );
}

const NONE_DOT: Partial<Record<NonNullable<Message["status"]>, string>> = { error: "#B42318", unverified: "#D99A1E", no_model: "#D99A1E" };

export function UserBubble({ text, pending }: { text: string; pending?: boolean }) {
  return (
    <div className={pending ? "rise" : undefined} style={sx("display: flex; justify-content: flex-end")}>
      <p style={sx("margin: 0; max-width: 80%; background: #EFECE6; border-radius: 18px; padding: 10px 16px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere")}>{text}</p>
    </div>
  );
}

/** "Now asking the Legal folder": shown in the thread when the scope changes. */
export function ScopeDivider({ text, dot }: { text: string; dot: React.CSSProperties }) {
  return (
    <div className="fade" style={sx("display: flex; align-items: center; gap: 12px; font-size: 12px; color: #6E6A64")}>
      <span style={sx("flex: 1; height: 1px; background: #E7E4DE")} />
      <span style={dot} />
      {text}
      <span style={sx("flex: 1; height: 1px; background: #E7E4DE")} />
    </div>
  );
}

/** The line before an answer arrives: the logo loader and a shimmering stage. */
export function Thinking({ text }: { text: string }) {
  return (
    <div className="rise" role="status" aria-live="polite" style={sx("display: flex; align-items: center; gap: 10px")}>
      <LogoLoader size={16} />
      <span className="shim" style={sx("font-size: 13.5px")}>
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
  /** The open source's number, 0 for none. */
  open: number;
  onToggleSource: (n: number) => void;
  /** Plays the seal's glow (the first verified answer). */
  glow?: boolean;
  onAskAgain?: () => void;
  onRevealed?: () => void;
  /** Phone layout: the open source shows as a bottom sheet over the page. */
  phone?: boolean;
}

/** One assistant message: a sourced answer, or a short "not found / declined" line with any closest passages. */
export function MessageView({ message, fresh = false, scope, open, onToggleSource, glow, onAskAgain, onRevealed, phone = false }: Props) {
  const reveal = useReveal(message.content, fresh && message.role === "assistant");
  const end = useRef<HTMLSpanElement>(null);
  const revealedRef = useRef(false);
  useEffect(() => {
    if (!fresh || !reveal.done || revealedRef.current) return;
    revealedRef.current = true;
    end.current?.scrollIntoView({ block: "nearest", behavior: reducedMotionNow() ? "auto" : "smooth" });
    onRevealed?.();
  }, [fresh, reveal.done, onRevealed]);

  if (message.role === "user") return <UserBubble text={message.content} pending={message.id === "pending"} />;

  const cited = message.sources.filter((s) => s.kind === "cited");
  const related = message.sources.filter((s) => s.kind === "related");
  const isAnswer = (message.status === "answered" || message.status === "partial") && cited.length > 0;

  if (!isAnswer) {
    return (
      <div className="rise">
        <div style={sx("display: flex; gap: 10px; align-items: flex-start; color: #4A4743; line-height: 1.6")}>
          <span style={{ ...sx("width: 7px; height: 7px; border-radius: 9px; background: #B8B2A8; margin-top: 9px; flex: none"), background: (message.status && NONE_DOT[message.status]) || "#B8B2A8" }} />
          <p style={sx("margin: 0; white-space: pre-wrap")}>{message.content}</p>
        </div>
        {related.length > 0 && (
          <div style={sx("margin: 12px 0 0 17px")}>
            <div style={sx("display: flex; flex-wrap: wrap; align-items: center; gap: 8px")}>
              <span style={sx("font-size: 12px; color: #6E6A64; margin-right: 4px")}>Closest passages</span>
              {related.map((s) => (
                <SourceChip key={s.n} s={s} open={open === s.n} onClick={() => onToggleSource(s.n)} />
              ))}
            </div>
            <Sources sources={related} open={open} onToggle={onToggleSource} phone={phone} />
          </div>
        )}
      </div>
    );
  }

  const quotes = cited.reduce((sum, s) => sum + s.quotes.length, 0);
  const outdated = cited.find((s) => s.outdated && s.currentVersion);
  const partial = message.status === "partial";
  return (
    <div className="fade">
      {scope && (
        <div style={sx("margin-bottom: 8px; display: flex; align-items: center; gap: 7px; font-size: 12px; color: #6E6A64")}>
          <span style={scopeDot(scope)} />
          Answered from {scope.phrase} · {scope.count}
        </div>
      )}
      {outdated && (
        <div
          className="rise"
          style={sx(
            "margin-bottom: 10px; display: flex; gap: 10px; align-items: center; font-size: 12.5px; color: #8A5A0B; background: #FBF3E2; border: 1px solid #F1DFB8; border-radius: 10px; padding: 7px 8px 7px 12px",
          )}
        >
          From version {outdated.version}. This document is now version {outdated.currentVersion}.
          {onAskAgain && (
            <button
              type="button"
              className="btn"
              onClick={onAskAgain}
              style={sx("margin-left: auto; height: 26px; flex: none; border: 1px solid #E9D3A3; background: #fff; border-radius: 7px; padding: 0 10px; font-size: 12px; color: #1D1C1A")}
            >
              Ask again
            </button>
          )}
        </div>
      )}
      <AnswerText text={reveal.text} open={open} onCite={onToggleSource} caret={!reveal.done} />
      {reveal.done && (
        <div className={fresh ? "rise" : undefined} style={sx("margin-top: 14px")}>
          <div style={sx("display: flex; flex-wrap: wrap; align-items: center; gap: 8px")}>
            <span
              className={glow ? "glow" : undefined}
              style={sx(
                partial
                  ? "display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 500; color: #8A5A0B; margin-right: 4px; padding: 3px 10px 3px 6px; border: 1px solid #F1DFB8; background: #FBF3E2; border-radius: 99px"
                  : "display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 500; color: #17695A; margin-right: 4px; padding: 3px 10px 3px 6px; border: 1px solid #BFD9CF; background: #EAF3EF; border-radius: 99px",
              )}
            >
              <CheckIcon />
              {partial
                ? `Partial · your documents cover part of this · ${quotes} quote${quotes === 1 ? "" : "s"} matched`
                : `Sourced · ${quotes} quote${quotes === 1 ? "" : "s"} matched word for word`}
            </span>
            {cited.map((s) => (
              <SourceChip key={s.n} s={s} open={open === s.n} onClick={() => onToggleSource(s.n)} />
            ))}
          </div>
          <Sources sources={cited} open={open} onToggle={onToggleSource} phone={phone} />
        </div>
      )}
      <span ref={end} aria-hidden style={sx("display: block; height: 1px")} />
    </div>
  );
}
