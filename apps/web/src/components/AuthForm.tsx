"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { api, ApiError, signOutSettled } from "@/lib/api";
import { afterExit, MOTION, useReducedMotion } from "@/lib/motion";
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
        "background: var(--c-ffffff); border: 1px solid var(--c-e7e4de); border-radius: 18px; padding: 22px; min-height: 330px; box-shadow: 0 1px 2px var(--a-29-28-26-0p04), 0 18px 40px -20px var(--a-29-28-26-0p16)",
      )}
    >
      <div style={sx("display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--c-6e6a64)")}>
        <span style={sx("width: 8px; height: 8px; border-radius: 3px; background: var(--c-6f86a6)")} />
        Legal · 1 doc
      </div>
      {d.q && (
        <p className="rise" style={sx("margin: 16px 0 0 auto; width: fit-content; background: var(--c-f4f2ee); border-radius: 14px; padding: 8px 14px; font-size: 13px")}>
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
          <div style={sx("margin-top: 14px; border: 1px solid var(--c-e7e4de); border-radius: 12px; padding: 12px 14px; background: var(--c-faf9f6)")}>
            <div style={sx("display: flex; gap: 8px; font-size: 12px; color: var(--c-6e6a64)")}>
              <span style={sx("font-weight: 500; color: var(--c-1d1c1a)")}>northwind-msa.pdf</span>
              <span>page 1</span>
              <span>v2</span>
            </div>
            <p style={sx("margin: 8px 0 0; font-size: 12.5px; line-height: 1.6; color: var(--c-4a4743)")}>
              …may terminate for convenience by{" "}
              <mark style={{ ...sx("border-radius: 3px; padding: 0 2px; color: var(--c-1d1c1a); transition: background-color var(--dur-screen) var(--ease-out)"), background: d.marked ? "var(--c-fbebc3)" : "transparent" }}>
                giving sixty (60) days written notice
              </mark>{" "}
              to the other party.
            </p>
          </div>
        </div>
      </div>
      {d.ok && (
        <p className="rise" style={sx("margin: 14px 0 0; display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 500; color: var(--accent-text)")}>
          <CheckIcon />
          Sourced · quote matched word for word
        </p>
      )}
    </div>
  );
}

const LABEL = "font-size: 13px; font-weight: 500; color: var(--c-4a4743)";
const FIELD_NOTE = "display: block; margin: 6px 0 0; font-size: 12px; line-height: 1.45; color: var(--c-6e6a64)";
const FIELD_ERROR = "display: block; margin: 6px 0 0; font-size: 13px; line-height: 1.45; color: var(--c-a1402e)";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 10;

type Field = "email" | "password";
type FieldErrors = Partial<Record<Field, string>>;
/** The phone layout asks for the email first, then the password. */
type Step = "email" | "password";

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
  /** Let the phone layout's Continue and Change move between the steps (nothing is ever sent). */
  steps?: boolean;
  busy?: boolean;
  /** A form-level error, as the server sends it. */
  error?: string;
  fields?: FieldErrors;
  email?: string;
  /** Phone layout only: which of the two steps to show (the email step if left out). */
  step?: Step;
}

/** Which way the phone layout slides: forward to the password step or to the other form, or back. */
type Slide = "fwd" | "back";

/**
 * Set by the phone layout's "Sign in" / "Create an account" link just before it navigates, so the
 * other form slides in from the side the link points to instead of rising in as on a first visit.
 * Module state lives for the page's lifetime only; a fresh load starts it empty, so the server's
 * render and the first client render agree.
 */
let switchSlide: Slide | null = null;

/**
 * The phone layout's proof card: a question types in, the answer's quote appears and is
 * highlighted, then the green "Sourced" check. Pure CSS on an 8 s loop (.pc-* in globals.css);
 * with reduced motion the animations are off and the base styles are the final frame.
 */
function ProofCard({ className }: { className: string }) {
  return (
    <div className={`pcard ${className}`} role="img" aria-label="Example: the question What's the notice period gets an answer quoting the contract, marked Sourced.">
      <div className="pc-qrow">
        <span className="pc-q">
          <span className="pc-qt">{"What's the notice period?"}</span>
        </span>
      </div>
      <p className="pc-a">
        …by giving <mark className="pc-m">sixty (60) days written notice</mark>
      </p>
      <p className="pc-ok">
        <CheckIcon />
        Sourced · northwind-msa.pdf, page 1
      </p>
    </div>
  );
}

/**
 * Sign up and sign in. Desktop (768 px and up): the form on the left, the live answer demo on the
 * right. Phones: their own one-screen layout (.pauth), a small proof card above a two-step form,
 * the email first and then the password. Both layouts are in the page and CSS shows one, so the
 * server render is right for either; they share the request and its errors.
 */
export function AuthForm({ mode, demoAt, preview }: { mode: "login" | "signup"; demoAt?: number; preview?: AuthPreview }) {
  const router = useRouter();
  const ids = useId();
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const pEmailRef = useRef<HTMLInputElement>(null);
  const pPasswordRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(preview?.error ?? null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>(preview?.fields ?? {});
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(preview?.busy ?? false);
  const [leaving, setLeaving] = useState(false);
  // Set when the server locks sign-in (too many failed attempts) or rate-limits it.
  const [waitUntil, setWaitUntil] = useState<number | null>(null);
  const waitLeft = useSecondsLeft(waitUntil);
  const isSignup = mode === "signup";
  // Phone layout: the step on show, the email the first step accepted, and the field to focus
  // once a step change has rendered (the field isn't in the page until then).
  const [step, setStep] = useState<Step>(preview?.step ?? "email");
  const [phoneEmail, setPhoneEmail] = useState(preview?.email ?? "");
  const focusAfterStep = useRef<Field | null>(null);
  // Phone layout: how the current content came in. null: a first visit (it rises in, staggered);
  // otherwise it slid in from the side, after a step change or the switch from the other form.
  const [arrived] = useState<Slide | null>(() => switchSlide);
  const [slide, setSlide] = useState<Slide | null>(null);
  useEffect(() => {
    switchSlide = null;
  }, []);

  useEffect(() => {
    const f = focusAfterStep.current;
    if (!f) return;
    focusAfterStep.current = null;
    (f === "email" ? pEmailRef : pPasswordRef).current?.focus();
  }, [step]);

  const focusField = (f: Field) => (f === "email" ? emailRef : passwordRef).current?.focus();
  const clearField = (f: Field) => {
    if (fieldErrors[f]) setFieldErrors((errs) => ({ ...errs, [f]: undefined }));
  };

  /** The request both layouts make once their own checks pass. onFieldError gets the field a 400 names. */
  async function send(email: string, password: string, onFieldError: (f: Field) => void) {
    setBusy(true);
    try {
      await signOutSettled();
      await api(`/auth/${mode}`, { method: "POST", body: JSON.stringify({ email, password }) });
      setLeaving(true);
      await afterExit(MOTION.screen);
      router.replace("/");
    } catch (err) {
      const field = err instanceof ApiError && err.status === 400 && (err.field === "email" || err.field === "password") ? err.field : null;
      if (field) {
        setFieldErrors({ [field]: (err as Error).message });
        onFieldError(field);
      } else {
        setError((err as Error).message);
      }
      setWaitUntil(err instanceof ApiError && err.status === 429 && err.retryAfter ? deadlineIn(err.retryAfter) : null);
      setBusy(false);
    }
  }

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
    await send(email, password, focusField);
  }

  /**
   * Go to the other phone step and focus its field once it has rendered. The step changes at once
   * (only the new step slides in), so focus moves within the same tap and the keyboard stays up.
   */
  function goToStep(next: Step) {
    focusAfterStep.current = next;
    if (next !== step) setSlide(next === "password" ? "fwd" : "back");
    setStep(next);
  }

  /** Phone: the email step checks only the email and moves on; the password step sends. */
  async function phoneSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || (preview && !preview.steps)) return;
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    setError(null);
    if (step === "email") {
      const emailProblem = checkAuthFields(mode, email, "").email;
      setFieldErrors(emailProblem ? { email: emailProblem } : {});
      if (emailProblem) {
        pEmailRef.current?.focus();
        return;
      }
      setPhoneEmail(email);
      goToStep("password");
      return;
    }
    const password = String(form.get("password") ?? "");
    const problems = checkAuthFields(mode, email, password);
    setFieldErrors(problems);
    if (problems.email) {
      goToStep("email");
      return;
    }
    if (problems.password) {
      pPasswordRef.current?.focus();
      return;
    }
    if (preview) return;
    // An email the server turns down is shown under the email field, on the first step.
    await send(email, password, (f) => (f === "email" ? goToStep("email") : pPasswordRef.current?.focus()));
  }

  /** Phone: "Change" goes back to the email step with the email still filled in. */
  function changeEmail() {
    setFieldErrors({});
    setError(null);
    goToStep("email");
  }

  const label = waitLeft > 0 ? `Try again in ${shortWait(waitLeft)}` : busy ? (isSignup ? "Creating account" : "Signing in") : isSignup ? "Create account" : "Sign in";
  const emailErrId = `${ids}-email-error`;
  const passwordId = `${ids}-password`;
  const passwordNoteId = `${ids}-password-note`;
  const passwordErrId = `${ids}-password-error`;
  const passwordDescribedBy = [fieldErrors.password ? passwordErrId : null, isSignup ? passwordNoteId : null].filter(Boolean).join(" ") || undefined;

  const screen = leaving ? "leave" : "screen";
  const onPasswordStep = step === "password";
  const pEmailErrId = `${ids}-p-email-error`;
  const pPasswordId = `${ids}-p-password`;
  const pPasswordNoteId = `${ids}-p-password-note`;
  const pPasswordErrId = `${ids}-p-password-error`;
  const pPasswordDescribedBy = [fieldErrors.password ? pPasswordErrId : null, isSignup ? pPasswordNoteId : null].filter(Boolean).join(" ") || undefined;
  const pLabel = onPasswordStep ? label : "Continue";
  // First visit: the staggered rise. After a step change, the step's own content slides in; after the
  // switch from the other form, everything below the logo does.
  const enter = (d: number) => (slide || arrived ? "" : `rise d${d}`);
  const stepIn = slide ? `stepin${slide === "back" ? " back" : ""}` : "";
  const switchIn = arrived ? `stepin${arrived === "back" ? " back" : ""}` : "";

  return (
    <main style={sx("min-height: 100dvh; color: var(--c-1d1c1a); font-size: 14px; background: var(--c-faf9f6)")}>
      {/* Phones (under 768 px). Hidden on desktop by CSS; see .pauth in globals.css. */}
      <div className={`pauth ${leaving ? "leave" : arrived ? "" : "screen"}`} data-noscroll="">
        <div className={`pa-top ${arrived ? "" : "rise d1"}`}>
          <Wordmark size={24} />
        </div>
        <div className={`pa-main ${switchIn}`}>
          <ProofCard className={arrived ? "" : "rise d2"} />
          <h1 key={`h-${step}`} className={`pa-h ${enter(3)} ${stepIn}`}>
            {onPasswordStep ? (isSignup ? "Create a password" : "Enter your password") : isSignup ? "Create your account" : "Welcome back"}
          </h1>
          {onPasswordStep ? (
            <p key="s-password" className={`pa-chip ${enter(3)} ${stepIn}`}>
              <span className="pa-chipmail">{phoneEmail}</span>
              <button type="button" className="pa-change" onClick={changeEmail} disabled={busy} aria-label={`Change email (${phoneEmail})`}>
                Change
              </button>
            </p>
          ) : (
            <p key="s-email" className={`pa-sub ${enter(3)} ${stepIn}`}>
              {isSignup ? "Ask your documents. Every answer shows its source." : "Sign in to ask your documents."}
            </p>
          )}
          <form className={`pa-form ${enter(4)}`} noValidate onSubmit={phoneSubmit} aria-busy={busy}>
            {onPasswordStep ? (
              <div key="f-password" className={stepIn}>
                {/* The accepted email, kept in the form for the request and for password managers. */}
                <input className="srOnly" type="email" name="email" autoComplete="username" value={phoneEmail} readOnly tabIndex={-1} aria-hidden />
                <div style={sx("position: relative")}>
                  <label style={sx("display: block")}>
                    <span className="pa-lab">Password</span>
                    <input
                      ref={pPasswordRef}
                      id={pPasswordId}
                      className="authin pw pa-in"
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
                      aria-describedby={pPasswordDescribedBy}
                      onChange={() => clearField("password")}
                    />
                  </label>
                  <button
                    type="button"
                    className="pwtog pa-tog"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-controls={pPasswordId}
                  >
                    <EyeIcon off={showPassword} />
                  </button>
                </div>
                {fieldErrors.password && (
                  <span id={pPasswordErrId} className="pa-err">
                    {fieldErrors.password}
                  </span>
                )}
                {isSignup && (
                  <span id={pPasswordNoteId} className="pa-note">
                    At least 10 characters, and not a common password.
                  </span>
                )}
              </div>
            ) : (
              <div key="f-email" className={stepIn}>
                <label style={sx("display: block")}>
                  <span className="pa-lab">Email</span>
                  <input
                    ref={pEmailRef}
                    className="authin pa-in"
                    type="email"
                    name="email"
                    inputMode="email"
                    autoComplete="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="next"
                    required
                    maxLength={254}
                    defaultValue={phoneEmail}
                    placeholder="you@company.com"
                    aria-invalid={fieldErrors.email ? true : undefined}
                    aria-describedby={fieldErrors.email ? pEmailErrId : undefined}
                    onChange={() => clearField("email")}
                  />
                </label>
                {fieldErrors.email && (
                  <span id={pEmailErrId} className="pa-err">
                    {fieldErrors.email}
                  </span>
                )}
              </div>
            )}
            {/* Kept in the page, empty, so screen readers announce an error when one appears. */}
            <div role="alert">{error && <p className="pa-banner rise">{error}</p>}</div>
            <button type="submit" className="btn pa-btn" disabled={busy || (onPasswordStep && waitLeft > 0)} style={{ opacity: onPasswordStep && waitLeft > 0 ? 0.6 : 1 }}>
              {busy && <Dots color="var(--c-faf9f6)" />}
              {pLabel}
            </button>
          </form>
          {!onPasswordStep && (
            <p className={`pa-switch ${enter(5)}`}>
              {isSignup ? "Already have an account?" : "New here?"}{" "}
              <Link
                href={isSignup ? "/login" : "/signup"}
                className="pa-link"
                onClick={() => {
                  // Sign up sits to the right of sign in.
                  switchSlide = isSignup ? "back" : "fwd";
                }}
              >
                {isSignup ? "Sign in" : "Create an account"}
              </Link>
            </p>
          )}
        </div>
        <p className="pa-foot">Private to your account. Every quote is checked against your file.</p>
      </div>
      {/* Desktop (768 px and up). */}
      <div className={`dauth ${screen}`} style={sx("min-height: 100dvh; display: flex; flex-wrap: wrap")}>
        <section className="authcol" style={sx("flex: 1 1 460px; display: flex; justify-content: center")}>
          <div style={sx("width: 100%; max-width: 360px")}>
            <div className="rise d1 wide">
              <Wordmark size={26} />
            </div>
            <h1 className="rise d2 authh" style={{ ...sx("font-weight: 400; line-height: 1.05; letter-spacing: -0.01em"), fontFamily: SERIF }}>
              {isSignup ? "Create your account" : "Welcome back"}
            </h1>
            <p className="rise d3 wide" style={sx("margin: 10px 0 0; color: var(--c-6e6a64); line-height: 1.55")}>
              Ask questions about your own documents. Every answer shows the exact passage it came from.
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
                    <p className="rise" style={sx("margin: 0 0 12px; font-size: 13px; line-height: 1.5; color: var(--c-a1402e); background: var(--c-fbedea); border: 1px solid var(--c-f2d3cc); border-radius: 10px; padding: 8px 12px")}>
                      {error}
                    </p>
                  )}
                </div>
                <button
                  type="submit"
                  className="btn tap authbtn"
                  disabled={busy || waitLeft > 0}
                  style={sx(
                    `width: 100%; border: 0; border-radius: 10px; background: var(--c-1d1c1a); color: var(--c-faf9f6); font-weight: 500; display: inline-flex; align-items: center; justify-content: center; gap: 10px; opacity: ${waitLeft > 0 ? 0.6 : 1}`,
                  )}
                >
                  {busy && <Dots color="var(--c-faf9f6)" />}
                  {label}
                </button>
              </div>
            </form>
            <p className="rise d5 authswitch" style={sx("margin: 22px 0 0; font-size: 13px; color: var(--c-6e6a64)")}>
              {isSignup ? "Already have an account?" : "New here?"}{" "}
              <Link
                href={isSignup ? "/login" : "/signup"}
                className="authlink"
                style={sx("font-weight: 500; color: var(--c-1d1c1a); text-decoration: underline; text-decoration-color: var(--c-d9d5cd); text-underline-offset: 4px")}
              >
                {isSignup ? "Sign in" : "Create an account"}
              </Link>
            </p>
          </div>
        </section>
        <section className="wide" style={sx("flex: 1 1 460px; background: var(--c-f4f2ee); border-left: 1px solid var(--c-e7e4de); display: flex; align-items: center; justify-content: center; padding: 48px")}>
          <div className="rise d6" style={sx("width: 100%; max-width: 440px")}>
            <AuthDemo at={demoAt} />
            <div style={sx("margin-top: 22px; display: flex; flex-direction: column; gap: 10px; font-size: 13px; color: var(--c-4a4743)")}>
              <div className="rise d4" style={sx("display: flex; gap: 10px")}>
                <span style={sx("font-weight: 500; color: var(--c-1d1c1a); width: 120px; flex: none")}>Cited or nothing</span>
                Every quote is checked against your file.
              </div>
              <div className="rise d5" style={sx("display: flex; gap: 10px")}>
                <span style={sx("font-weight: 500; color: var(--c-1d1c1a); width: 120px; flex: none")}>Private</span>
                Your files are visible only to you.
              </div>
              <div className="rise d6" style={sx("display: flex; gap: 10px")}>
                <span style={sx("font-weight: 500; color: var(--c-1d1c1a); width: 120px; flex: none")}>Latest version</span>
                New uploads replace old ones.
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
