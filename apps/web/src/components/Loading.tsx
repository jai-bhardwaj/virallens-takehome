"use client";

import { useEffect, useState } from "react";
import { CheckIcon, Logo, Skeleton, Wordmark } from "./ui";

/**
 * Launch screen: the app's own frame (header, sidebar, chat, composer) drawn as placeholders,
 * so nothing jumps when the session, documents and chat arrive.
 */
export function AppSkeleton({ error, onRetry }: { error?: string | null; onRetry?: () => void }) {
  return (
    <div className="flex h-dvh flex-col" aria-busy={!error}>
      <header className="flex shrink-0 items-center justify-between border-b border-sand-200 bg-sand-50 px-4 pt-[var(--safe-top)]">
        <div className="flex h-14 items-center">
          <Wordmark size={26} />
        </div>
        <Skeleton className="h-7 w-7 rounded-full" />
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[340px_1fr]">
        <div className="hidden border-r border-sand-200 bg-sand-100/60 p-3 md:block">
          <Skeleton className="h-24 w-full rounded-xl" />
          <div className="mt-6 space-y-3 px-2">
            {["w-28", "w-20", "w-24"].map((w) => (
              <div key={w} className="flex items-center gap-2.5">
                <Skeleton className="h-2.5 w-2.5" />
                <Skeleton className={`h-3 ${w}`} />
              </div>
            ))}
          </div>
          <div className="mt-6 space-y-2">
            {["w-40", "w-32", "w-36"].map((w) => (
              <div key={w} className="flex items-center gap-3 rounded-xl border border-sand-200 bg-white p-3">
                <Skeleton className="h-9 w-9" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className={`h-3 ${w}`} />
                  <Skeleton className="h-2.5 w-20" />
                </div>
              </div>
            ))}
          </div>
        </div>
        <main className="flex min-h-0 flex-col">
          <div className="flex flex-1 items-center justify-center px-6">
            {error ? (
              <div className="animate-rise max-w-sm text-center" role="alert">
                <p className="text-sm text-sand-700">{error}</p>
                {onRetry && (
                  <button type="button" onClick={onRetry} className="btn-secondary tap mt-4">
                    Try again
                  </button>
                )}
              </div>
            ) : (
              <div className="animate-fade flex flex-col items-center gap-3 text-sand-500" role="status">
                <span className="breathe">
                  <Logo size={36} />
                </span>
                <span className="text-xs">Opening your documents</span>
              </div>
            )}
          </div>
          <div className="border-t border-sand-200 px-4 pb-[calc(0.75rem+var(--safe-bottom))] pt-3">
            <div className="mx-auto max-w-3xl">
              <Skeleton className="mb-2 h-6 w-48 rounded-full" />
              <Skeleton className="h-12 w-full rounded-xl" />
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

/** Placeholder bubbles while the chat history loads. */
export function ChatSkeleton() {
  return (
    <div className="space-y-6" aria-label="Loading chat" role="status">
      <div className="flex justify-end">
        <Skeleton className="h-10 w-56 rounded-2xl" />
      </div>
      <div className="flex gap-3">
        <Skeleton className="hidden h-[26px] w-[26px] rounded-lg sm:block" />
        <div className="flex-1 space-y-2 rounded-2xl border border-sand-200 bg-white p-4">
          <Skeleton className="h-3 w-11/12" />
          <Skeleton className="h-3 w-10/12" />
          <Skeleton className="h-3 w-7/12" />
        </div>
      </div>
    </div>
  );
}

export const ANSWER_STAGES = ["Searching your documents", "Reading the best passages", "Checking every quote against the source"] as const;

/**
 * What happens before an answer appears. The server does these in one request, so the
 * stages are paced by time; the last one stays until the verified answer arrives.
 */
export function AnswerProgress({ scopeLabel }: { scopeLabel: string }) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    const timers = [setTimeout(() => setStep(1), 1100), setTimeout(() => setStep(2), 3200)];
    return () => timers.forEach(clearTimeout);
  }, []);
  return (
    <div className="animate-rise flex gap-3" role="status" aria-live="polite">
      <div className="mt-1 hidden sm:block">
        <Logo size={26} />
      </div>
      <div className="rounded-2xl rounded-tl-md border border-sand-200 bg-white px-4 py-3 shadow-sm">
        <ol className="space-y-1.5 text-[13px]">
          {ANSWER_STAGES.map((label, i) => (
            <li
              key={label}
              className={`flex items-center gap-2.5 transition-opacity duration-[var(--motion-base)] ${i > step ? "opacity-35" : "opacity-100"}`}
            >
              <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
                {i < step ? (
                  <span className="animate-pop inline-flex h-4 w-4 items-center justify-center rounded-full bg-accent-600 text-white">
                    <CheckIcon className="h-2.5 w-2.5" />
                  </span>
                ) : i === step ? (
                  <span className="flex gap-0.5" aria-hidden>
                    {[0, 1, 2].map((d) => (
                      <span key={d} className="typing-dot h-1 w-1 rounded-full bg-sand-600" style={{ animationDelay: `${d * 0.15}s` }} />
                    ))}
                  </span>
                ) : (
                  <span className="h-1.5 w-1.5 rounded-full bg-sand-300" />
                )}
              </span>
              <span className={i === step ? "breathe text-sand-900" : "text-sand-600"}>
                {i === 0 ? `${label} · ${scopeLabel}` : label}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
