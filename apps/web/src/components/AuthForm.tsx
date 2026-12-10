"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { CheckIcon, deadlineIn, Logo, shortWait, Spinner, useSecondsLeft } from "./ui";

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

  return (
    <main className="grid min-h-full lg:grid-cols-[1.1fr_1fr]">
      <section className="hidden flex-col justify-between bg-gradient-to-br from-indigo-700 via-indigo-600 to-violet-600 p-12 text-white lg:flex">
        <div className="flex items-center gap-2.5 text-lg font-semibold">
          <span className="rounded-lg bg-white/15 p-0.5">
            <Logo size={30} />
          </span>
          Ask Your Docs
        </div>
        <div className="max-w-md">
          <h2 className="text-3xl font-semibold leading-tight tracking-tight">
            Answers from your documents, with the exact passage to prove it.
          </h2>
          <ul className="mt-8 space-y-4 text-sm text-indigo-50">
            {POINTS.map((p) => (
              <li key={p.title} className="flex gap-3">
                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/20">
                  <CheckIcon />
                </span>
                <span>
                  <span className="font-medium text-white">{p.title}</span> {p.body}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-indigo-200">PDF, Word, TXT, Markdown and CSV.</p>
      </section>

      <section className="flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-sm">
          <div className="flex items-center gap-2.5 lg:hidden">
            <Logo />
            <span className="text-lg font-semibold tracking-tight">Ask Your Docs</span>
          </div>
          <p className="mt-2 text-sm text-slate-600 lg:hidden">
            Ask questions about your documents. Every answer shows the exact passage it came from.
          </p>
          <h1 className="mt-8 text-2xl font-semibold tracking-tight lg:mt-0">
            {isSignup ? "Create your account" : "Welcome back"}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {isSignup ? "It takes ten seconds. Your files stay private to you." : "Sign in to your documents and chat."}
          </p>
          <form onSubmit={submit} className="mt-6 space-y-4">
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Email</span>
              <input type="email" name="email" required autoComplete="email" autoFocus className="field" />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Password</span>
              <input
                type="password"
                name="password"
                required
                minLength={isSignup ? 10 : undefined}
                maxLength={isSignup ? 128 : 256}
                autoComplete={isSignup ? "new-password" : "current-password"}
                aria-describedby={isSignup ? "password-hint" : undefined}
                className="field"
              />
              {isSignup && (
                <span id="password-hint" className="mt-1 block text-xs text-slate-500">
                  At least 10 characters, and not a common password.
                </span>
              )}
            </label>
            {error && (
              <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </p>
            )}
            <button type="submit" disabled={busy || waitLeft > 0} className="btn-primary w-full">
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
          <p className="mt-6 text-center text-sm text-slate-600">
            {isSignup ? "Already have an account? " : "New here? "}
            <Link href={isSignup ? "/login" : "/signup"} className="font-medium text-indigo-600 hover:underline">
              {isSignup ? "Sign in" : "Create an account"}
            </Link>
          </p>
        </div>
      </section>
    </main>
  );
}
