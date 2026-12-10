"use client";

import { Fragment, useState } from "react";
import { pagesLabel } from "@/lib/api";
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
    <p className="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 leading-relaxed text-slate-700">
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="rounded bg-yellow-200/80 px-0.5 text-slate-900">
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
        highlighted ? "border-indigo-400 bg-indigo-50/60 ring-2 ring-indigo-100" : "border-slate-200 bg-white"
      }`}
    >
      <div className="flex items-start gap-2.5">
        {source.kind === "cited" ? (
          <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-indigo-600 px-1 text-[11px] font-semibold text-white">
            {source.n}
          </span>
        ) : (
          <FileBadge name={source.documentName} />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="truncate font-medium text-slate-800">{source.documentName}</span>
            {isPaged(source.documentName) && <span className="text-slate-500">{pagesLabel(source)}</span>}
            <span className="rounded bg-slate-100 px-1 text-slate-500">v{source.version}</span>
          </div>
          {source.outdated && (
            <p className="mt-1 rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800">
              {source.currentVersion
                ? `From an older version. The document is now v${source.currentVersion}; ask again for a current answer.`
                : "This document was deleted."}
            </p>
          )}
          {source.quotes.map((q) => (
            <blockquote key={q} className="mt-2 border-l-2 border-indigo-400 pl-2.5 text-[13px] leading-snug text-slate-800">
              “{q}”
            </blockquote>
          ))}
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            className="mt-2 font-medium text-indigo-600 hover:underline"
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
  not_found: "border-slate-200 bg-slate-100",
  unverified: "border-amber-200 bg-amber-50",
  no_model: "border-amber-200 bg-amber-50",
  no_documents: "border-slate-200 bg-slate-100",
  declined: "border-slate-200 bg-slate-100",
  error: "border-red-200 bg-red-50",
  deleted: "border-slate-200 bg-slate-100 italic text-slate-500",
};

function VerifiedBadge({ count, partial }: { count: number; partial: boolean }) {
  return (
    <p
      className={`mb-2 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
        partial ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"
      }`}
    >
      <CheckIcon className="h-3 w-3" />
      {partial
        ? "Partial answer: your documents only cover part of this"
        : `Verified: ${count} quote${count === 1 ? "" : "s"} matched in the source text`}
    </p>
  );
}

export function MessageView({ message }: { message: Message }) {
  const [highlight, setHighlight] = useState<number | null>(null);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [copied, setCopied] = useState(false);

  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-indigo-600 px-4 py-2.5 text-sm text-white shadow-sm">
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
    <div className="flex gap-3">
      <div className="mt-1 hidden sm:block">
        <Logo size={26} />
      </div>
      <div className="min-w-0 max-w-[92%] flex-1 space-y-3">
        <div className={`group relative rounded-2xl rounded-tl-md border px-4 py-3 shadow-sm ${bubble ?? "border-slate-200 bg-white"}`}>
          {(message.status === "answered" || message.status === "partial") && (
            <VerifiedBadge count={quoteCount} partial={message.status === "partial"} />
          )}
          <AnswerText text={message.content} onCite={cite} />
          {message.status === "answered" || message.status === "partial" ? (
            <button
              type="button"
              onClick={() => void copy()}
              className="absolute right-2 top-2 rounded-md px-1.5 py-0.5 text-[11px] text-slate-400 opacity-0 transition hover:bg-slate-100 hover:text-slate-700 focus:opacity-100 group-hover:opacity-100"
            >
              {copied ? "Copied" : "Copy"}
            </button>
          ) : null}
        </div>
        {cited.length > 0 && (
          <div>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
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
        {related.length > 0 && (
          <div>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Closest passages (not an answer)
            </p>
            <ul className="space-y-2">
              {related.map((s) => (
                <SourceCard key={s.n} source={s} highlighted={false} open={open.has(s.n)} onToggle={() => toggle(s.n)} />
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
