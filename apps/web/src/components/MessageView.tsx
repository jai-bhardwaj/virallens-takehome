"use client";

import { useState } from "react";
import { pagesLabel } from "@/lib/api";
import type { Message, Source } from "@/lib/types";
import { AnswerText } from "./AnswerText";

const isPaged = (name: string) => name.toLowerCase().endsWith(".pdf");

function SourceCard({ source, highlighted }: { source: Source; highlighted: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <li
      id={`src-${source.n}`}
      className={`rounded-lg border p-3 text-xs transition ${
        highlighted ? "border-indigo-400 bg-indigo-50" : "border-slate-200 bg-white"
      }`}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {source.kind === "cited" && (
          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded bg-indigo-100 px-1 font-semibold text-indigo-700">
            {source.n}
          </span>
        )}
        <span className="font-medium text-slate-800">{source.documentName}</span>
        {isPaged(source.documentName) && <span className="text-slate-500">{pagesLabel(source)}</span>}
        <span className="text-slate-400">v{source.version}</span>
        {source.outdated && (
          <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800">
            {source.currentVersion
              ? `Older version: the document is now v${source.currentVersion}. Ask again for a current answer.`
              : "This document was deleted."}
          </span>
        )}
      </div>
      {source.quotes.map((q) => (
        <blockquote key={q} className="mt-2 border-l-2 border-indigo-300 pl-2 text-slate-700">
          “{q}”
        </blockquote>
      ))}
      <button type="button" onClick={() => setOpen((o) => !o)} className="mt-2 text-indigo-600 hover:underline">
        {open ? "Hide passage" : source.kind === "cited" ? "Show full passage" : "Show passage"}
      </button>
      {open && <pre className="mt-2 whitespace-pre-wrap rounded bg-slate-50 p-2 font-sans text-slate-700">{source.excerpt}</pre>}
    </li>
  );
}

const NOTICE: Partial<Record<NonNullable<Message["status"]>, string>> = {
  not_found: "border-slate-200 bg-slate-100",
  unverified: "border-amber-200 bg-amber-50",
  no_model: "border-amber-200 bg-amber-50",
  no_documents: "border-slate-200 bg-slate-100",
  error: "border-red-200 bg-red-50",
  deleted: "border-slate-200 bg-slate-100 italic text-slate-500",
};

export function MessageView({ message }: { message: Message }) {
  const [highlight, setHighlight] = useState<number | null>(null);

  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <p className="max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-indigo-600 px-4 py-2 text-sm text-white">
          {message.content}
        </p>
      </div>
    );
  }

  const cited = message.sources.filter((s) => s.kind === "cited");
  const related = message.sources.filter((s) => s.kind === "related");
  const notice = message.status ? NOTICE[message.status] : undefined;

  function cite(n: number) {
    setHighlight(n);
    document.getElementById(`${message.id}-src-${n}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  return (
    <div className="max-w-[90%] space-y-3">
      <div className={`rounded-2xl rounded-bl-sm border px-4 py-3 ${notice ?? "border-slate-200 bg-white"}`}>
        {message.status === "partial" && (
          <p className="mb-2 text-xs font-medium text-amber-700">Partial answer: your documents only cover part of this.</p>
        )}
        <AnswerText text={message.content} onCite={cite} />
      </div>
      {cited.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Sources</p>
          <ol className="space-y-2">
            {cited.map((s) => (
              <div key={s.n} id={`${message.id}-src-${s.n}`}>
                <SourceCard source={s} highlighted={highlight === s.n} />
              </div>
            ))}
          </ol>
        </div>
      )}
      {related.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Closest passages (not an answer)</p>
          <ul className="space-y-2">
            {related.map((s) => (
              <SourceCard key={s.n} source={s} highlighted={false} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
