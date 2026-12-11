"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { api, ApiError, signOutSettled } from "@/lib/api";
import { afterExit, useReducedMotion } from "@/lib/motion";
import { SERIF, sx } from "@/lib/sx";
import { CheckIcon, EyeIcon } from "./icons";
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
const FIELD_NOTE = "display: block; margin: 6px 0 0; font-size: 12px; line-height: 1.45; color: #6E6A64";
const FIELD_ERROR = "display: block; margin: 6px 0 0; font-size: 13px; line-height: 1.45; color: #A1402E";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 10;

type Field = "email" | "password";
type FieldErrors = Partial<Record<Field, string>>;

/** The form's own checks, so a phone shows a clear line under the field instead of the browser's bubble. */
export function checkAuthFields(mode: "login" | "signup", email: string, password: string): FieldErrors {
  const out: FieldErrors = {};
  const e = email.trim();
  if (!e) out.email = "Enter your email address.";
  else if (!EMAIL_RE.test(e)) out.email = "Enter an email address like name@company.com.";
  if (!password) out.password = mode === "signup" ? "Choose a password." : "Enter your password.";
  else if (mode === "signup" && [...password].length < MIN_PASSWORD) out.password = `Use at least ${MIN_PASSWORD} characters.`;
  return out;
}

export interface AuthPreview {
  busy?: boolean;
  /** A form-level error, as the server sends it. */
  error?: string;
  fields?: FieldErrors;
  email?: string;
}

/**
 * Sign up and sign in. Desktop: the form on the left, the live answer demo on the right. Phones
 * (under 768 px): one column, form first, with the demo replaced by a one-line value statement.
 */
export function AuthForm({ mode, demoAt, preview }: { mode: "login" | "signup"; demoAt?: number; preview?: AuthPreview }) {
  const router = useRouter();
  const ids = useId();
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(preview?.error ?? null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>(preview?.fields ?? {});
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(preview?.busy ?? false);
  const [leaving, setLeaving] = useState(false);
  // Set when the server locks sign-in (too many failed attempts) or rate-limits it.
  const [waitUntil, setWaitUntil] = useState<number | null>(null);
  const waitLeft = useSecondsLeft(waitUntil);
  const isSignup = mode === "signup";

  const focusField = (f: Field) => (f === "email" ? emailRef : passwordRef).current?.focus();
  const clearField = (f: Field) => {
    if (fieldErrors[f]) setFieldErrors((errs) => ({ ...errs, [f]: undefined }));
  };

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || preview) return;
    // Read the fields from the form itself, not from React state: browser autofill
    // and password managers can fill a field without firing the change event.
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const problems = checkAuthFields(mode, email, password);
    setFieldErrors(problems);
    setError(null);
    const first = (["email", "password"] as const).find((f) => problems[f]);
    if (first) {
      focusField(first);
      return;
    }
    setBusy(true);
    try {
      await signOutSettled();
      await api(`/auth/${mode}`, { method: "POST", body: JSON.stringify({ email, password }) });
      setLeaving(true);
      await afterExit(450);
      router.replace("/");
    } catch (err) {
      const field = err instanceof ApiError && err.status === 400 && (err.field === "email" || err.field === "password") ? err.field : null;
      if (field) {
        setFieldErrors({ [field]: (err as Error).message });
        focusField(field);
      } else {
        setError((err as Error).message);
      }
      setWaitUntil(err instanceof ApiError && err.status === 429 && err.retryAfter ? deadlineIn(err.retryAfter) : null);
      setBusy(false);
    }
  }

  const label = waitLeft > 0 ? `Try again in ${shortWait(waitLeft)}` : busy ? (isSignup ? "Creating account" : "Signing in") : isSignup ? "Create account" : "Sign in";
  const emailErrId = `${ids}-email-error`;
  const passwordId = `${ids}-password`;
  const passwordNoteId = `${ids}-password-note`;
  const passwordErrId = `${ids}-password-error`;
  const passwordDescribedBy = [fieldErrors.password ? passwordErrId : null, isSignup ? passwordNoteId : null].filter(Boolean).join(" ") || undefined;

  return (
    <main style={sx("min-height: 100dvh; color: #1D1C1A; font-size: 14px; background: #FAF9F6")}>
      <div className={leaving ? "leave" : "screen"} style={sx("min-height: 100dvh; display: flex; flex-wrap: wrap")}>
        <section className="authcol" style={sx("flex: 1 1 460px; display: flex; justify-content: center")}>
          <div style={sx("width: 100%; max-width: 360px")}>
            <div className="rise d1 wide">
              <Wordmark size={26} />
            </div>
            <div className="rise d1 ponly">
              <Wordmark size={24} />
            </div>
            <h1 className="rise d2 authh" style={{ ...sx("font-weight: 400; line-height: 1.05; letter-spacing: -0.01em"), fontFamily: SERIF }}>
              {isSignup ? "Create your account" : "Welcome back"}
            </h1>
            <p className="rise d3 wide" style={sx("margin: 10px 0 0; color: #6E6A64; line-height: 1.55")}>
              Ask questions about your own documents. Every answer shows the exact passage it came from.
            </p>
            <p className="rise d3 ponly" style={sx("margin: 8px 0 0; color: #6E6A64; line-height: 1.5")}>
              Every answer cites the exact passage.
            </p>
            <form className="rise d4 authform" noValidate onSubmit={submit} aria-busy={busy} style={sx("display: flex; flex-direction: column; gap: 14px")}>
              <div>
                <label style={sx("display: block")}>
                  <span style={sx(LABEL)}>Email</span>
                  <input
                    ref={emailRef}
                    className="authin"
                    type="email"
                    name="email"
                    inputMode="email"
                    autoComplete="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="go"
                    required
                    maxLength={254}
                    defaultValue={preview?.email}
                    autoFocus={!preview}
                    placeholder="you@company.com"
                    aria-invalid={fieldErrors.email ? true : undefined}
                    aria-describedby={fieldErrors.email ? emailErrId : undefined}
                    onChange={() => clearField("email")}
                  />
                </label>
                {fieldErrors.email && (
                  <span id={emailErrId} style={sx(FIELD_ERROR)}>
                    {fieldErrors.email}
                  </span>
                )}
              </div>
              <div>
                {/* The show/hide button sits over the field's right end, outside the label. */}
                <div style={sx("position: relative")}>
                  <label style={sx("display: block")}>
                    <span style={sx(LABEL)}>Password</span>
                    <input
                      ref={passwordRef}
                      id={passwordId}
                      className="authin pw"
                      type={showPassword ? "text" : "password"}
                      name="password"
                      required
                      minLength={isSignup ? MIN_PASSWORD : undefined}
                      maxLength={isSignup ? 128 : 256}
                      autoComplete={isSignup ? "new-password" : "current-password"}
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      enterKeyHint="go"
                      placeholder={isSignup ? "At least 10 characters" : "Your password"}
                      aria-invalid={fieldErrors.password ? true : undefined}
                      aria-describedby={passwordDescribedBy}
                      onChange={() => clearField("password")}
                    />
                  </label>
                  <button
                    type="button"
                    className="pwtog"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-controls={passwordId}
                  >
                    <EyeIcon off={showPassword} />
                  </button>
                </div>
                {fieldErrors.password && (
                  <span id={passwordErrId} style={sx(FIELD_ERROR)}>
                    {fieldErrors.password}
                  </span>
                )}
                {isSignup && (
                  <span id={passwordNoteId} style={sx(FIELD_NOTE)}>
                    At least 10 characters, and not a common password.
                  </span>
                )}
              </div>
              <div>
                {/* Kept in the page, empty, so screen readers announce an error when one appears. */}
                <div role="alert">
                  {error && (
                    <p className="rise" style={sx("margin: 0 0 12px; font-size: 13px; line-height: 1.5; color: #A1402E; background: #FBEDEA; border: 1px solid #F2D3CC; border-radius: 10px; padding: 8px 12px")}>
                      {error}
                    </p>
                  )}
                </div>
                <button
                  type="submit"
                  className="btn tap authbtn"
                  disabled={busy || waitLeft > 0}
                  style={sx(
                    `width: 100%; border: 0; border-radius: 10px; background: #1D1C1A; color: #FAF9F6; font-weight: 500; display: inline-flex; align-items: center; justify-content: center; gap: 10px; opacity: ${waitLeft > 0 ? 0.6 : 1}`,
                  )}
                >
                  {busy && <Dots color="#FAF9F6" />}
                  {label}
                </button>
              </div>
            </form>
            <p className="rise d5 authswitch" style={sx("margin: 22px 0 0; font-size: 13px; color: #6E6A64")}>
              {isSignup ? "Already have an account?" : "New here?"}{" "}
              <Link
                href={isSignup ? "/login" : "/signup"}
                className="authlink"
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
