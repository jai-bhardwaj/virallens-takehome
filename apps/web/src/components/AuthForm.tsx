"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { afterExit, useReducedMotion } from "@/lib/motion";
import { SERIF, sx } from "@/lib/sx";
import { CheckIcon } from "./icons";
import { deadlineIn, Dots, shortWait, useSecondsLeft, Wordmark } from "./ui";

const LOOP_MS = 9500;
const STILL_MS = 6000;
const FULL = "Either party can end the agreement by giving sixty (60) days written notice";

/** The prototype's demoVals(t): what the answer demo shows t ms into its 9.5 s loop. */
export function demoFrame(t: number) {
  const streamStart = 2300;
  const streamEnd = 4200;
  const chars = t < streamStart ? 0 : Math.min(FULL.length, Math.round(((t - streamStart) / (streamEnd - streamStart)) * FULL.length));
  return {
    q: t > 500,
    dots: t > 1300 && t < streamStart,
    a: t >= streamStart,
    text: FULL.slice(0, chars),
    caret: t >= streamStart && chars < FULL.length,
    pill: chars >= FULL.length,
    pillOn: t > 4500,
    open: t > 4900,
    marked: t > 5400,
    ok: t > 5800,
  };
}

/** The animated answer on the right of the sign-in page. With reduced motion it is a still frame. */
export function AuthDemo({ at }: { at?: number }) {
  const reduced = useReducedMotion();
  const [t, setT] = useState(at ?? 0);
  useEffect(() => {
    if (reduced || at !== undefined) return;
    const start = Date.now();
    const iv = setInterval(() => setT((Date.now() - start) % LOOP_MS), 70);
    return () => clearInterval(iv);
  }, [reduced, at]);
  const d = demoFrame(at ?? (reduced ? STILL_MS : t));
  return (
    <div
      aria-hidden
      style={sx(
        "background: #fff; border: 1px solid #E7E4DE; border-radius: 18px; padding: 22px; min-height: 330px; box-shadow: 0 1px 2px rgba(29,28,26,.04), 0 18px 40px -20px rgba(29,28,26,.16)",
      )}
    >
      <div style={sx("display: flex; align-items: center; gap: 8px; font-size: 12px; color: #6E6A64")}>
        <span style={sx("width: 8px; height: 8px; border-radius: 3px; background: #6F86A6")} />
        Legal · 1 doc
      </div>
      {d.q && (
        <p className="rise" style={sx("margin: 16px 0 0 auto; width: fit-content; background: #F4F2EE; border-radius: 14px; padding: 8px 14px; font-size: 13px")}>
          What is the notice period for termination?
        </p>
      )}
      {d.dots && (
        <div className="fade" style={sx("margin-top: 18px; display: flex; gap: 10px; align-items: center")}>
          <Dots />
          <span className="shim" style={sx("font-size: 12.5px")}>
            Checking every quote against the file
          </span>
        </div>
      )}
      {d.a && (
        <p style={sx("margin: 18px 0 0; font-size: 14px; line-height: 1.65")}>
          {d.text}
          {d.caret && <span className="caret" />}
          {d.pill && <span className={d.pillOn ? "pill on" : "pill"}>1</span>}
        </p>
      )}
      <div className={d.open ? "exp on" : "exp"}>
        <div>
          <div style={sx("margin-top: 14px; border: 1px solid #E7E4DE; border-radius: 12px; padding: 12px 14px; background: #FAF9F6")}>
            <div style={sx("display: flex; gap: 8px; font-size: 12px; color: #6E6A64")}>
              <span style={sx("font-weight: 500; color: #1D1C1A")}>northwind-msa.pdf</span>
              <span>page 1</span>
              <span>v2</span>
            </div>
            <p style={sx("margin: 8px 0 0; font-size: 12.5px; line-height: 1.6; color: #4A4743")}>
              …may terminate for convenience by{" "}
              <mark style={{ ...sx("border-radius: 3px; padding: 0 2px; color: #1D1C1A; transition: background .6s ease"), background: d.marked ? "#FBEBC3" : "transparent" }}>
                giving sixty (60) days written notice
              </mark>{" "}
              to the other party.
            </p>
          </div>
        </div>
      </div>
      {d.ok && (
        <p className="rise" style={sx("margin: 14px 0 0; display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 500; color: #17695A")}>
          <CheckIcon />
          Sourced · quote matched word for word
        </p>
      )}
    </div>
  );
}

const LABEL = "font-size: 13px; font-weight: 500; color: #4A4743";
const INPUT = "display: block; margin-top: 6px; width: 100%; height: 42px; border: 1px solid #E7E4DE; background: #fff; border-radius: 10px; padding: 0 14px; font: inherit; outline: none";

/** Sign up and sign in: the form on the left, the live answer demo on the right (hidden on phones). */
export function AuthForm({ mode, demoAt, preview }: { mode: "login" | "signup"; demoAt?: number; preview?: { busy?: boolean; error?: string } }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(preview?.error ?? null);
  const [busy, setBusy] = useState(preview?.busy ?? false);
  const [leaving, setLeaving] = useState(false);
  // Set when the server locks sign-in (too many failed attempts) or rate-limits it.
  const [waitUntil, setWaitUntil] = useState<number | null>(null);
  const waitLeft = useSecondsLeft(waitUntil);
  const isSignup = mode === "signup";

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || preview) return;
    // Read the fields from the form itself, not from React state: browser autofill
    // and password managers can fill a field without firing the change event.
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "");
    const password = String(form.get("password") ?? "");
    setBusy(true);
    setError(null);
    try {
      await api(`/auth/${mode}`, { method: "POST", body: JSON.stringify({ email, password }) });
      setLeaving(true);
      await afterExit(450);
      router.replace("/");
    } catch (err) {
      setError((err as Error).message);
      setWaitUntil(err instanceof ApiError && err.status === 429 && err.retryAfter ? deadlineIn(err.retryAfter) : null);
      setBusy(false);
    }
  }

  const label = waitLeft > 0 ? `Try again in ${shortWait(waitLeft)}` : busy ? (isSignup ? "Creating account" : "Signing in") : isSignup ? "Create account" : "Sign in";

  return (
    <main style={sx("min-height: 100dvh; color: #1D1C1A; font-size: 14px; background: #FAF9F6")}>
      <div className={leaving ? "leave" : "screen"} style={sx("min-height: 100dvh; display: flex; flex-wrap: wrap")}>
        <section style={sx("flex: 1 1 460px; display: flex; align-items: center; justify-content: center; padding: calc(48px + var(--safe-top)) 24px calc(48px + var(--safe-bottom))")}>
          <div style={sx("width: 100%; max-width: 360px")}>
            <div className="rise d1">
              <Wordmark size={26} />
            </div>
            <h1 className="rise d2" style={{ ...sx("margin: 48px 0 0; font-weight: 400; font-size: 40px; line-height: 1.05; letter-spacing: -0.01em"), fontFamily: SERIF }}>
              {isSignup ? "Create your account" : "Welcome back"}
            </h1>
            <p className="rise d3" style={sx("margin: 10px 0 0; color: #6E6A64; line-height: 1.55")}>
              Ask questions about your own documents. Every answer shows the exact passage it came from.
            </p>
            <form className="rise d4" onSubmit={submit} style={sx("margin-top: 32px; display: flex; flex-direction: column; gap: 14px")}>
              <label style={sx("display: block")}>
                <span style={sx(LABEL)}>Email</span>
                <input type="email" name="email" required autoComplete="email" autoFocus={!preview} placeholder="you@company.com" style={sx(INPUT)} />
              </label>
              <label style={sx("display: block")}>
                <span style={sx(LABEL)}>Password</span>
                <input
                  type="password"
                  name="password"
                  required
                  minLength={isSignup ? 10 : undefined}
                  maxLength={isSignup ? 128 : 256}
                  autoComplete={isSignup ? "new-password" : "current-password"}
                  aria-describedby={isSignup ? "password-hint" : undefined}
                  placeholder={isSignup ? "At least 10 characters" : "Your password"}
                  style={sx(INPUT)}
                 
                />
                {isSignup && (
                  <span id="password-hint" style={sx("display: block; margin-top: 6px; font-size: 12px; color: #6E6A64")}>
                    At least 10 characters, and not a common password.
                  </span>
                )}
              </label>
              {error && (
                <p role="alert" className="rise" style={sx("margin: 0; font-size: 13px; line-height: 1.5; color: #A1402E; background: #FBEDEA; border: 1px solid #F2D3CC; border-radius: 10px; padding: 8px 12px")}>
                  {error}
                </p>
              )}
              <button
                type="submit"
                className="btn tap"
                disabled={busy || waitLeft > 0}
                style={sx(
                  `height: 42px; border: 0; border-radius: 10px; background: #1D1C1A; color: #FAF9F6; font-weight: 500; display: inline-flex; align-items: center; justify-content: center; gap: 10px; opacity: ${waitLeft > 0 ? 0.6 : 1}`,
                )}
              >
                {busy && <Dots color="#FAF9F6" />}
                {label}
              </button>
            </form>
            <p className="rise d5" style={sx("margin: 22px 0 0; font-size: 13px; color: #6E6A64")}>
              {isSignup ? "Already have an account?" : "New here?"}{" "}
              <Link
                href={isSignup ? "/login" : "/signup"}
                style={sx("font-weight: 500; color: #1D1C1A; text-decoration: underline; text-decoration-color: #D9D5CD; text-underline-offset: 4px")}
              >
                {isSignup ? "Sign in" : "Create an account"}
              </Link>
            </p>
          </div>
        </section>
        <section className="wide" style={sx("flex: 1 1 460px; background: #F4F2EE; border-left: 1px solid #E7E4DE; display: flex; align-items: center; justify-content: center; padding: 48px")}>
          <div className="rise d6" style={sx("width: 100%; max-width: 440px")}>
            <AuthDemo at={demoAt} />
            <div style={sx("margin-top: 22px; display: flex; flex-direction: column; gap: 10px; font-size: 13px; color: #4A4743")}>
              <div className="rise d4" style={sx("display: flex; gap: 10px")}>
                <span style={sx("font-weight: 500; color: #1D1C1A; width: 120px; flex: none")}>Cited or nothing</span>
                Every quote is checked against your file.
              </div>
              <div className="rise d5" style={sx("display: flex; gap: 10px")}>
                <span style={sx("font-weight: 500; color: #1D1C1A; width: 120px; flex: none")}>Private</span>
                Your files are visible only to you.
              </div>
              <div className="rise d6" style={sx("display: flex; gap: 10px")}>
                <span style={sx("font-weight: 500; color: #1D1C1A; width: 120px; flex: none")}>Latest version</span>
                New uploads replace old ones.
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
