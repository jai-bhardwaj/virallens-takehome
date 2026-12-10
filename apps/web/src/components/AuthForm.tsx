"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { CheckIcon, deadlineIn, shortWait, Spinner, useSecondsLeft, Wordmark } from "./ui";

const POINTS = [
  { title: "Cited or nothing.", body: "Every quote is checked against your file before you see it. If the documents don't say, you are told so." },
  { title: "Private by default.", body: "Your files and chat are visible only to your account. Delete means the text, the search index and old answers go too." },
  { title: "Always the latest version.", body: "Upload a file with the same name and answers switch to the new version." },
];

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Set when the server locks sign-in (too many failed attempts) or rate-limits it.
  const [waitUntil, setWaitUntil] = useState<number | null>(null);
  const waitLeft = useSecondsLeft(waitUntil);
  const isSignup = mode === "signup";

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // Read the fields from the form itself, not from React state: browser autofill
    // and password managers can fill a field without firing the change event.
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "");
    const password = String(form.get("password") ?? "");
    setBusy(true);
    setError(null);
    try {
      await api(`/auth/${mode}`, { method: "POST", body: JSON.stringify({ email, password }) });
      router.replace("/");
    } catch (err) {
      setError((err as Error).message);
      setWaitUntil(err instanceof ApiError && err.status === 429 && err.retryAfter ? deadlineIn(err.retryAfter) : null);
      setBusy(false);
    }
  }

  const delay = (i: number) => ({ animationDelay: `${i * 60}ms` });

  return (
    <main className="grid min-h-dvh lg:grid-cols-[1fr_1.05fr]">
      <section className="flex items-center justify-center px-5 pb-[calc(3rem+var(--safe-bottom))] pt-[calc(3rem+var(--safe-top))]">
        <div className="w-full max-w-sm">
          <div className="animate-rise" style={delay(0)}>
            <Wordmark size={28} />
          </div>
          <h1 className="animate-rise mt-12 font-serif text-[40px] font-normal leading-[1.05] tracking-[-0.01em]" style={delay(1)}>
            {isSignup ? "Create your account" : "Welcome back"}
          </h1>
          <p className="animate-rise mt-2.5 text-sm leading-relaxed text-sand-600" style={delay(2)}>
            Ask questions about your own documents. Every answer shows the exact passage it came from.
          </p>
          <form onSubmit={submit} className="animate-rise mt-8 space-y-4" style={delay(3)}>
            <label className="block">
              <span className="text-[13px] font-medium text-sand-700">Email</span>
              <input type="email" name="email" required autoComplete="email" autoFocus placeholder="you@company.com" className="field tap" />
            </label>
            <label className="block">
              <span className="text-[13px] font-medium text-sand-700">Password</span>
              <input
                type="password"
                name="password"
                required
                minLength={isSignup ? 10 : undefined}
                maxLength={isSignup ? 128 : 256}
                autoComplete={isSignup ? "new-password" : "current-password"}
                aria-describedby={isSignup ? "password-hint" : undefined}
                className="field tap"
              />
              {isSignup && (
                <span id="password-hint" className="mt-1 block text-xs text-sand-500">
                  At least 10 characters, and not a common password.
                </span>
              )}
            </label>
            {error && (
              <p role="alert" className="animate-rise rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                {error}
              </p>
            )}
            <button type="submit" disabled={busy || waitLeft > 0} className="btn-primary tap h-11 w-full">
              {busy && <Spinner />}
              {waitLeft > 0
                ? `Try again in ${shortWait(waitLeft)}`
                : busy
                  ? isSignup
                    ? "Creating account"
                    : "Signing in"
                  : isSignup
                    ? "Create account"
                    : "Sign in"}
            </button>
          </form>
          <p className="animate-rise mt-6 text-center text-sm text-sand-600" style={delay(4)}>
            {isSignup ? "Already have an account? " : "New here? "}
            <Link href={isSignup ? "/login" : "/signup"} className="font-medium text-sand-900 underline decoration-sand-300 underline-offset-4 hover:decoration-sand-900">
              {isSignup ? "Sign in" : "Create an account"}
            </Link>
          </p>
        </div>
      </section>

      <section className="hidden flex-col justify-center border-l border-sand-200 bg-sand-100 p-12 lg:flex">
        <div className="animate-rise mx-auto max-w-md" style={delay(5)}>
          <h2 className="font-serif text-[34px] leading-[1.1] tracking-[-0.01em] text-sand-900">
            Answers from your documents, with the exact passage to prove it.
          </h2>
          <ul className="mt-8 space-y-4 text-sm text-sand-700">
            {POINTS.map((p, i) => (
              <li key={p.title} className="animate-rise flex gap-3" style={delay(6 + i)}>
                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent-600 text-white">
                  <CheckIcon className="h-3 w-3" />
                </span>
                <span>
                  <span className="font-medium text-sand-900">{p.title}</span> {p.body}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-10 text-xs text-sand-500">PDF, Word, TXT, Markdown and CSV.</p>
        </div>
      </section>
    </main>
  );
}
