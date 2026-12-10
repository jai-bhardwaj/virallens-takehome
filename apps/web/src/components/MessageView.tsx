"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { pagesLabel } from "@/lib/api";
import { reducedMotionNow, useReveal } from "@/lib/motion";
import type { Message, Source } from "@/lib/types";
import { AnswerText } from "./AnswerText";
import { CheckIcon, FileBadge, Logo } from "./ui";

const isPaged = (name: string) => name.toLowerCase().endsWith(".pdf");

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Splits the passage so each verified quote can be marked. Whitespace may differ between quote and passage. */
function markQuotes(excerpt: string, quotes: string[]) {
  const patterns = quotes
    .map((q) => q.trim().split(/\s+/).filter(Boolean).map(escapeRegExp).join("\\s+"))
    .filter(Boolean);
  if (!patterns.length) return [excerpt];
  return excerpt.split(new RegExp(`(${patterns.join("|")})`, "gi"));
}

function Passage({ excerpt, quotes }: { excerpt: string; quotes: string[] }) {
  const parts = markQuotes(excerpt, quotes);
  return (
    <p className="animate-rise mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap rounded-lg bg-sand-50 p-3 leading-relaxed text-sand-700">
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="rounded bg-[#fbebc3] px-0.5 text-sand-900">
            {part}
          </mark>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </p>
  );
}

interface CardProps {
  source: Source;
  highlighted: boolean;
  open: boolean;
  onToggle: () => void;
  domId?: string;
}

function SourceCard({ source, highlighted, open, onToggle, domId }: CardProps) {
  return (
    <li
      id={domId}
      className={`scroll-mt-4 rounded-xl border p-3 text-xs transition ${
        highlighted ? "border-accent-400 bg-accent-50/60 ring-2 ring-accent-100" : "border-sand-200 bg-white"
      }`}
    >
      <div className="flex items-start gap-2.5">
        {source.kind === "cited" ? (
          <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-accent-600 px-1 text-[11px] font-semibold text-white">
            {source.n}
          </span>
        ) : (
          <FileBadge name={source.documentName} />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="truncate font-medium text-sand-800">{source.documentName}</span>
            {isPaged(source.documentName) && <span className="text-sand-500">{pagesLabel(source)}</span>}
            <span className="rounded bg-sand-100 px-1 text-sand-500">v{source.version}</span>
          </div>
          {source.outdated && (
            <p className="mt-1 rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800">
              {source.currentVersion
                ? `From an older version. The document is now v${source.currentVersion}; ask again for a current answer.`
                : "This document was deleted."}
            </p>
          )}
          {source.quotes.map((q) => (
            <blockquote key={q} className="mt-2 border-l-2 border-accent-400 pl-2.5 text-[13px] leading-snug text-sand-800">
              “{q}”
            </blockquote>
          ))}
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            className="mt-2 font-medium text-accent-600 hover:underline"
          >
            {open ? "Hide passage" : source.kind === "cited" ? "Show it in the document" : "Show passage"}
          </button>
          {open && <Passage excerpt={source.excerpt} quotes={source.quotes} />}
        </div>
      </div>
    </li>
  );
}

const BUBBLE: Partial<Record<NonNullable<Message["status"]>, string>> = {
  not_found: "border-sand-200 bg-sand-100",
  unverified: "border-amber-200 bg-amber-50",
  no_model: "border-amber-200 bg-amber-50",
  no_documents: "border-sand-200 bg-sand-100",
  declined: "border-sand-200 bg-sand-100",
  error: "border-red-200 bg-red-50",
  deleted: "border-sand-200 bg-sand-100 italic text-sand-500",
};

function VerifiedBadge({ count, partial }: { count: number; partial: boolean }) {
  return (
    <p
      className={`animate-rise mt-3 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium ${
        partial ? "border-amber-200 bg-amber-50 text-amber-800" : "border-accent-200 bg-accent-50 text-accent-700"
      }`}
    >
      <span className="relative inline-flex">
        {!partial && <span aria-hidden className="ring-pulse absolute inset-0 rounded-full bg-accent-400 [animation-iteration-count:2]" />}
        <CheckIcon className="relative h-3 w-3" />
      </span>
      {partial
        ? "Partial answer: your documents only cover part of this"
        : `Verified: ${count} quote${count === 1 ? "" : "s"} matched in the source text`}
    </p>
  );
}

/**
 * One message. `fresh` is true only for an answer that just arrived: its text, already verified
 * on the server, is revealed with a caret, and the badge and sources follow once it's all shown.
 */
export function MessageView({ message, fresh = false }: { message: Message; fresh?: boolean }) {
  const reveal = useReveal(message.content, fresh && message.role === "assistant");
  const end = useRef<HTMLSpanElement>(null);
  // When a fresh answer has finished appearing, bring its badge and sources into view.
  useEffect(() => {
    if (fresh && reveal.done) end.current?.scrollIntoView({ block: "nearest", behavior: reducedMotionNow() ? "auto" : "smooth" });
  }, [fresh, reveal.done]);
  const [highlight, setHighlight] = useState<number | null>(null);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [copied, setCopied] = useState(false);

  if (message.role === "user") {
    return (
      <div className={`flex justify-end ${message.id === "pending" ? "animate-rise" : ""}`}>
        <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-sand-150 px-4 py-2.5 text-sm text-sand-900">
          {message.content}
        </p>
      </div>
    );
  }

  const cited = message.sources.filter((s) => s.kind === "cited");
  const related = message.sources.filter((s) => s.kind === "related");
  const bubble = message.status ? BUBBLE[message.status] : undefined;
  const quoteCount = cited.reduce((sum, s) => sum + s.quotes.length, 0);

  const toggle = (n: number) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });

  function cite(n: number) {
    setHighlight(n);
    setOpen((prev) => new Set(prev).add(n));
    document.getElementById(`${message.id}-src-${n}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  async function copy() {
    await navigator.clipboard.writeText(message.content.replace(/\s*\[\d+\]/g, ""));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className={`flex gap-3 ${fresh ? "animate-fade" : ""}`}>
      <div className="mt-1 hidden sm:block">
        <Logo size={26} />
      </div>
      <div className="min-w-0 max-w-[92%] flex-1 space-y-3">
        <div className={`group relative rounded-2xl rounded-tl-md border px-4 py-3 shadow-sm ${bubble ?? "border-sand-200 bg-white"}`}>
          <AnswerText text={reveal.text} onCite={cite} caret={!reveal.done} />
          {reveal.done && (message.status === "answered" || message.status === "partial") && (
            <VerifiedBadge count={quoteCount} partial={message.status === "partial"} />
          )}
          {reveal.done && (message.status === "answered" || message.status === "partial") ? (
            <button
              type="button"
              onClick={() => void copy()}
              className="absolute right-2 top-2 rounded-md px-1.5 py-0.5 text-[11px] text-sand-400 opacity-0 transition hover:bg-sand-100 hover:text-sand-700 focus:opacity-100 group-hover:opacity-100"
            >
              {copied ? "Copied" : "Copy"}
            </button>
          ) : null}
        </div>
        {reveal.done && cited.length > 0 && (
          <div className={fresh ? "animate-rise" : undefined}>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-sand-500">
              Sources · click a number to jump to it
            </p>
            <ol className="space-y-2">
              {cited.map((s) => (
                <SourceCard
                  key={s.n}
                  domId={`${message.id}-src-${s.n}`}
                  source={s}
                  highlighted={highlight === s.n}
                  open={open.has(s.n)}
                  onToggle={() => toggle(s.n)}
                />
              ))}
            </ol>
          </div>
        )}
        {reveal.done && related.length > 0 && (
          <div className={fresh ? "animate-rise" : undefined}>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-sand-500">
              Closest passages (not an answer)
            </p>
            <ul className="space-y-2">
              {related.map((s) => (
                <SourceCard key={s.n} source={s} highlighted={false} open={open.has(s.n)} onToggle={() => toggle(s.n)} />
              ))}
            </ul>
          </div>
        )}
        <span ref={end} aria-hidden className="block h-px" />
      </div>
    </div>
  );
}
