"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { AppView, type AppViewInitial, type AppViewProps, type ThreadItem } from "@/components/AppView";
import { AuthForm } from "@/components/AuthForm";
import { LaunchScreen } from "@/components/Loading";
import { LogoLoader } from "@/components/LogoLoader";
import type { AnswerScope } from "@/components/MessageView";
import type { BatchView, FolderSuggestionView, UploadItem } from "@/components/Sidebar";
import { ToastView } from "@/components/Toasts";
import { ConfirmDialog } from "@/components/ui";
import { scopeInfo } from "@/lib/scope";
import { sx } from "@/lib/sx";
import type { Chat, DocumentInfo, Folder, Message, Scope, Usage } from "@/lib/types";
import * as F from "./fixtures";

const noop = () => {};

const LEGAL: AnswerScope = { phrase: "the Legal folder", count: "1 doc", kind: "folder", color: "var(--c-6f86a6)" };
const ALL3: AnswerScope = { phrase: "all documents", count: "3 docs", kind: "all" };

interface Fixture {
  docs?: DocumentInfo[];
  /** The account's folders; Legal, Finance and People when left out. */
  folders?: Folder[];
  scope?: Scope;
  uploads?: UploadItem[];
  suggestions?: Map<string, FolderSuggestionView>;
  batch?: BatchView | null;
  thread?: (Message | { divider: string; scope: Scope })[];
  freshId?: string;
  answerScopes?: Record<string, AnswerScope>;
  asking?: boolean;
  stage?: number;
  question?: string;
  error?: string;
  usage?: Usage;
  steps?: [boolean, boolean, boolean];
  initial?: AppViewInitial;
  confirm?: { title: string; body: string; confirmLabel: string; danger?: boolean };
  toast?: { text: string; actions?: { label: string; primary?: boolean }[] };
  answers?: boolean;
  glowId?: string;
  chats?: Chat[];
  chatsMore?: number;
  activeChatId?: string;
}

const three = [F.msa, F.vendor, F.handbook];
/** Select mode: the three files plus a few more, three of them selected. */
const SELECT_DOCS = [F.msa, F.vendor, F.handbook, ...F.bulkDocs.slice(0, 7)];
const SELECTED = ["d-vendor", "d-handbook", "b1"];

/**
 * Phone states: other states drawn in phone-sized frames (390×844 and 360×740), so the phone layout
 * shows at any window width. Each frame is its own viewport, so the real phone CSS applies.
 */
function PhoneFrames({ frames }: { frames: { s: string; w: number; h: number; label: string }[] }) {
  // ?theme=dark on this page draws every frame dark too.
  const theme = useSearchParams().get("theme");
  const themed = theme === "dark" || theme === "light" ? `&theme=${theme}` : "";
  return (
    <main style={sx("min-height: 100dvh; background: var(--c-ece9e3); padding: 32px 24px 56px; display: flex; flex-wrap: wrap; gap: 32px; justify-content: safe center; align-items: flex-start; overflow-x: auto")}>
      {frames.map((f) => (
        <figure key={f.label} style={sx("margin: 0")}>
          <iframe
            title={f.label}
            src={`/states?s=${f.s}&frame=1${themed}`}
            width={f.w}
            height={f.h}
            style={sx("display: block; border: 1px solid var(--c-d9d5cd); border-radius: 28px; background: var(--c-faf9f6); box-shadow: 0 18px 40px -24px var(--a-29-28-26-0p3)")}
          />
          <figcaption style={sx("margin-top: 10px; text-align: center; font-size: 12px; color: var(--c-6e6a64)")}>{f.label}</figcaption>
        </figure>
      ))}
    </main>
  );
}
/** The prototype's loader showcase: every size on a light and a dark ground. */
function LoaderShowcase() {
  const sizes = [16, 24, 32, 48] as const;
  const row = (dark: boolean) => (
    <div
      style={sx(
        `margin-top: ${dark ? 10 : 20}px; ${dark ? "background: var(--c-1d1c1a)" : "border: 1px solid var(--c-e7e4de); background: var(--c-ffffff)"}; border-radius: 16px; padding: 22px 24px; display: flex; align-items: flex-end; justify-content: space-around; gap: 16px`,
      )}
    >
      {sizes.map((n) => (
        <div key={n} style={sx("display: flex; flex-direction: column; align-items: center; gap: 10px")}>
          <LogoLoader size={n} />
          <span style={sx(`font: 500 11px var(--font-mono); color: ${dark ? "var(--c-b8b2a8)" : "var(--c-6e6a64)"}`)}>{n}</span>
        </div>
      ))}
    </div>
  );
  return (
    <main className="launch" style={sx("min-height: 100dvh; display: flex; align-items: center; justify-content: center; padding: 32px 16px; background: var(--c-faf9f6)")}>
      <div style={sx("width: 100%; max-width: 560px")}>
        <h1 style={sx("margin: 0; font-family: var(--font-serif); font-weight: 400; font-size: 32px; line-height: 1.1; letter-spacing: -0.01em")}>Loader</h1>
        <p style={sx("margin: 6px 0 0; font-size: 13px; line-height: 1.55; color: var(--c-6e6a64)")}>
          The Sourced mark reading a page: the highlight glides down the lines while they breathe. With reduced motion it only pulses slowly.
        </p>
        {row(false)}
        {row(true)}
      </div>
    </main>
  );
}

/** What a motion fixture exposes for layout-check.html's motion strip (?motion=message, ?motion=answer). */
type MotionWindow = Window & { __motionAsk?: () => void; __motionAnswer?: () => void };

/**
 * The thread with a question being asked and then answered, driven from outside so the motion strip
 * can freeze each frame: window.__motionAsk() adds the question and the stage line, and
 * window.__motionAnswer() brings in the answer as a fresh one (it rises in and is written out).
 */
function MotionMessage() {
  const [stage, setStage] = useState<0 | 1 | 2>(0);
  useEffect(() => {
    const w = window as MotionWindow;
    w.__motionAsk = () => flushSync(() => setStage(1));
    w.__motionAnswer = () => flushSync(() => setStage(2));
    return () => {
      delete w.__motionAsk;
      delete w.__motionAnswer;
    };
  }, []);
  const thread = stage === 0 ? [F.q2, F.a2] : stage === 1 ? [F.q2, F.a2, { ...F.q1, id: "pending" }] : [F.q2, F.a2, F.q1, F.a1];
  return (
    <AppView
      {...build({ docs: three, thread, asking: stage === 1, stage: 1, freshId: stage === 2 ? "a1" : undefined, answerScopes: { a1: LEGAL }, steps: [true, true, true], ...CHAT, initial: { tab: "chat" } })}
    />
  );
}

const phone = (s: string, label: string) => ({ s, w: 390, h: 844, label: `${label} · 390 × 844` });
const small = (s: string, label: string) => ({ s, w: 360, h: 740, label: `${label} · 360 × 740` });
const sized = (s: string, w: number, h: number, label: string) => ({ s, w, h, label: `${label} · ${w} × ${h}` });
/** The phone sign-in screens at the smallest and largest phones they must fit without scrolling, and with a keyboard open (560 px or less tall). */
const authSizes = (s: string, label: string) => [sized(s, 360, 640, label), sized(s, 390, 844, label), sized(s, 430, 932, label), sized(s, 360, 480, `${label}, keyboard open`)];
/** Where the History button sits in a 1440 px window, for fixtures that open the dropdown. */
const HIST_POS = { right: 61, top: 59 };
const CHAT = { chats: F.chats, activeChatId: "c1" };
const POP = { left: 284, top: 236 };

/** The phone Files tab with some of everything: files in folders and not, a suggestion, a warning, one uploading and one failed. */
const FILES_LIST = [F.msa, F.vendor, F.handbook, { ...F.bulkDocs[0], folderId: "f-legal" }, { ...F.bulkDocs[1], folderId: "f-finance" }, F.bulkDocs[2], F.bulkDocs[4]];
/** Inside the Legal folder: three files. */
const LEGAL_DOCS = [F.msa, { ...F.bulkDocs[0], folderId: "f-legal" }, { ...F.bulkDocs[3], folderId: "f-legal" }, F.vendor, F.handbook];
/** The phone redesign's screens, each at 360 px wide. */
const PHONE_SCREENS = ["files-empty", "files-list", "folder-view", "upload-sheet", "chat-empty", "chat-answer", "chat-source", "account-menu", "settings", "delete-account"];

/** Every state the prototype shows, drawn by the real components with made-up data. */
export const STATES: Record<string, { title: string; note?: string; fixture?: Fixture; render?: () => React.ReactNode }> = {
  signup: { title: "Sign up", note: "The answer demo loops on the right; with reduced motion it is a still frame.", render: () => <AuthForm mode="signup" preview={{}} /> },
  "signup-busy": { title: "Sign up, submitting", render: () => <AuthForm mode="signup" preview={{ busy: true }} demoAt={6000} /> },
  login: { title: "Sign in", render: () => <AuthForm mode="login" preview={{}} /> },
  "login-error": { title: "Sign in, wrong password", render: () => <AuthForm mode="login" preview={{ error: "Wrong email or password." }} demoAt={6000} /> },
  "login-password": {
    title: "Sign in, password step (phone layout; narrow the window under 768 px)",
    render: () => <AuthForm mode="login" preview={{ email: "sam@company.com", step: "password" }} demoAt={6000} />,
  },
  "login-password-error": {
    title: "Sign in, password step, wrong password (phone layout)",
    render: () => <AuthForm mode="login" preview={{ email: "sam@company.com", step: "password", error: "Wrong email or password." }} demoAt={6000} />,
  },
  "signup-password": {
    title: "Sign up, password step (phone layout)",
    render: () => <AuthForm mode="signup" preview={{ email: "sam@company.com", step: "password" }} demoAt={6000} />,
  },
  "signup-mismatch": {
    title: "Sign up, passwords don't match (rules ticked as they are met)",
    render: () => <AuthForm mode="signup" preview={{ email: "sam@company.com", password: "harbor lamp river", confirm: "harbor lamp rivet" }} demoAt={6000} />,
  },
  "signup-match": {
    title: "Sign up, both passwords match",
    render: () => <AuthForm mode="signup" preview={{ email: "sam@company.com", password: "harbor lamp river", confirm: "harbor lamp river" }} demoAt={6000} />,
  },
  "signup-password-mismatch": {
    title: "Sign up, password step, passwords don't match (phone layout)",
    render: () => <AuthForm mode="signup" preview={{ email: "sam@company.com", step: "password", password: "harbor lamp river", confirm: "harbor lamp rivet" }} demoAt={6000} />,
  },
  "signup-email-error": {
    title: "Sign up, email step with an email error (phone layout)",
    render: () => <AuthForm mode="signup" preview={{ email: "sam@company", fields: { email: "Enter an email address like name@company.com." } }} demoAt={6000} />,
  },
  "auth-errors": {
    title: "Sign up, inline field errors",
    render: () => (
      <AuthForm mode="signup" preview={{ email: "sam@company", fields: { email: "Enter an email address like name@company.com.", password: "Choose a password." } }} demoAt={6000} />
    ),
  },
  "login-phone": {
    title: "Phone: sign in, email step (proof card, headline, Continue)",
    note: "Drawn in phone-sized frames.",
    render: () => <PhoneFrames frames={[phone("login", "Sign in"), small("login", "Sign in")]} />,
  },
  "signup-phone": {
    title: "Phone: sign up, email step",
    note: "Drawn in phone-sized frames.",
    render: () => <PhoneFrames frames={[phone("signup", "Sign up"), small("signup", "Sign up")]} />,
  },
  "auth-phone-error": {
    title: "Phone: an error under the email field, and a server error on the password step",
    note: "Drawn in phone-sized frames.",
    render: () => <PhoneFrames frames={[phone("signup-email-error", "Sign up, email error"), small("login-password-error", "Sign in, wrong password")]} />,
  },
  "phone-login-email": {
    title: "Phone sign-in, step 1 (email) at 360 × 640, 390 × 844, 430 × 932 and with the keyboard open",
    note: "Drawn in phone-sized frames; none should scroll.",
    render: () => <PhoneFrames frames={authSizes("login", "Sign in, email")} />,
  },
  "phone-login-password": {
    title: "Phone sign-in, step 2 (password) at each phone size and with the keyboard open",
    note: "Drawn in phone-sized frames; none should scroll.",
    render: () => <PhoneFrames frames={authSizes("login-password", "Sign in, password")} />,
  },
  "phone-signup-password": {
    title: "Phone sign-up, step 2 (create a password) at each phone size",
    note: "Drawn in phone-sized frames; none should scroll.",
    render: () => <PhoneFrames frames={authSizes("signup-password", "Sign up, password")} />,
  },
  "phone-signup-mismatch": {
    title: "Phone sign-up, step 2 with passwords that don't match, at each phone size",
    note: "Drawn in phone-sized frames; none should scroll.",
    render: () => <PhoneFrames frames={authSizes("signup-password-mismatch", "Sign up, mismatch")} />,
  },
  "phone-signup-email-error": {
    title: "Phone sign-up with an email error at each phone size",
    note: "Drawn in phone-sized frames; none should scroll.",
    render: () => <PhoneFrames frames={authSizes("signup-email-error", "Sign up, email error")} />,
  },
  "motion-auth": {
    title: "Motion: phone sign-in with an email filled in; Continue slides to the password step (Change slides back)",
    note: "For layout-check.html?motion=auth-step. Nothing is sent.",
    render: () => <AuthForm mode="login" preview={{ email: "sam@company.com", steps: true }} demoAt={6000} />,
  },
  "motion-auth-password": {
    title: "Motion: phone sign-in on the password step; Change slides back to the email step",
    note: "For layout-check.html?motion=auth-back. Nothing is sent.",
    render: () => <AuthForm mode="login" preview={{ email: "sam@company.com", step: "password", steps: true }} demoAt={6000} />,
  },
  "motion-message": {
    title: "Motion: a question and its answer arriving (window.__motionAsk(), then window.__motionAnswer())",
    note: "For layout-check.html?motion=message and ?motion=answer.",
    render: () => <MotionMessage />,
  },
  "auth-still": { title: "Sign up, demo still frame (reduced motion)", render: () => <AuthForm mode="signup" preview={{}} demoAt={6000} /> },
  launch: { title: "Launch: the loader and \"Opening your documents\"", render: () => <LaunchScreen /> },
  "launch-error": { title: "Launch: could not reach the server", render: () => <LaunchScreen error="Can't reach the server. Check that the API is running." onRetry={noop} /> },
  loader: { title: "Loader at 16, 24, 32 and 48 px, light and dark", render: () => <LoaderShowcase /> },
  layout: {
    title: "Layout: Files, the chat panel with History and New chat (open a source for the viewer)",
    fixture: { docs: three, suggestions: F.suggestions, thread: [F.q1, F.a1], answerScopes: { a1: LEGAL }, steps: [true, true, true], ...CHAT },
  },
  "history-100": {
    title: "History with 100 saved chats (50 loaded, Show more for the rest)",
    fixture: { docs: three, thread: [F.q1, F.a1], answerScopes: { a1: LEGAL }, steps: [true, true, true], chats: F.manyChats.slice(0, 50), chatsMore: 50, activeChatId: "m1", initial: { history: { pos: HIST_POS, now: F.historyNow } } },
  },
  history: {
    title: "History dropdown: New chat, search, chats by day, the open chat marked",
    note: "Positioned for a 1440 px window.",
    fixture: { docs: three, thread: [F.q1, F.a1], answerScopes: { a1: LEGAL }, steps: [true, true, true], ...CHAT, initial: { history: { pos: HIST_POS, now: F.historyNow } } },
  },
  "history-search": {
    title: "History: search filters titles",
    fixture: { docs: three, thread: [F.q1, F.a1], steps: [true, true, true], ...CHAT, initial: { history: { pos: HIST_POS, now: F.historyNow, query: "invoice" } } },
  },
  "history-menu": {
    title: "History: a chat's menu (Rename, Delete…)",
    note: "Positioned for a 1440 px window.",
    fixture: {
      docs: three,
      thread: [F.q1, F.a1],
      steps: [true, true, true],
      ...CHAT,
      initial: { history: { pos: HIST_POS, now: F.historyNow, menuFor: { chatId: "c2", pos: { left: 1139, top: 176 } } } },
    },
  },
  "history-rename": {
    title: "History: renaming a chat inline (Enter saves, Esc cancels)",
    fixture: { docs: three, thread: [F.q1, F.a1], steps: [true, true, true], ...CHAT, initial: { history: { pos: HIST_POS, now: F.historyNow, renaming: "c2" } } },
  },
  "history-delete": {
    title: "History: delete-chat confirm",
    fixture: { docs: three, thread: [F.q1, F.a1], steps: [true, true, true], ...CHAT, initial: { history: { pos: HIST_POS, now: F.historyNow, deleting: "c2" } } },
  },
  "history-empty": {
    title: "History: no chats yet",
    fixture: { docs: three, steps: [true, false, false], initial: { history: { pos: HIST_POS, now: F.historyNow } } },
  },
  "history-phone": {
    title: "Phone: History as a bottom sheet",
    render: () => <PhoneFrames frames={[phone("history", "History"), small("history-empty", "No chats yet")]} />,
  },
  viewer: {
    title: "Source viewer: a third column at 1200 px and up, over the chat with a scrim below",
    fixture: { docs: three, thread: [F.q1, F.a1], answerScopes: { a1: LEGAL }, steps: [true, true, true], ...CHAT, initial: { viewer: { messageId: "a1", n: 1 } } },
  },
  "viewer-outdated": {
    title: "Source viewer: a quote from an older version",
    fixture: { docs: three, thread: [F.q1, F.a1Outdated], answerScopes: { a1old: LEGAL }, steps: [true, true, true], ...CHAT, initial: { viewer: { messageId: "a1old", n: 1 } } },
  },
  "viewer-laptop": {
    title: "Source viewer on a laptop and a tablet (overlays the chat with a scrim)",
    note: "Drawn in 1024 and 900 px frames.",
    render: () => <PhoneFrames frames={[sized("viewer", 1024, 720, "Laptop"), sized("viewer", 900, 700, "Tablet"), sized("viewer", 1200, 760, "Desktop, three columns")]} />,
  },
  "viewer-phone": {
    title: "Phone: the source viewer as a full-height sheet",
    render: () => <PhoneFrames frames={[phone("viewer", "Exact match"), small("sheet-over-chat", "Closest passage over a later answer")]} />,
  },
  "tab-files": {
    title: "Files tab (phones; the Files panel full width)",
    note: "Narrow the window under 768 px, or see phone-tabs.",
    fixture: { docs: three, suggestions: F.suggestions, ...CHAT, initial: { tab: "files" } },
  },
  "tab-chat": {
    title: "Chat tab (phones)",
    note: "Narrow the window under 768 px, or see phone-tabs.",
    fixture: { docs: three, scope: { kind: "folder", id: "f-legal" }, thread: [F.q1, F.a1], answerScopes: { a1: LEGAL }, steps: [true, true, true], ...CHAT, initial: { tab: "chat" } },
  },
  "phone-tabs": {
    title: "Phone: Files and Chat tabs",
    render: () => <PhoneFrames frames={[phone("tab-files", "Files tab"), phone("tab-chat", "Chat tab"), small("empty-new", "No documents: Files first")]} />,
  },
  "empty-new": { title: "Empty: no documents yet", fixture: { docs: [], usage: F.usage({ docs: 0, questions: 0, creditsLeft: 2000 }), steps: [false, false, false] } },
  "empty-docs": {
    title: "Empty: documents, starter questions",
    fixture: { docs: [F.msaV1, F.vendor], suggestions: new Map([["d-msa", { name: "Legal", reason: 'the file name says "msa"', folderId: null, color: null }], ...F.suggestions]), steps: [true, false, false] },
  },
  shell: { title: "Files panel: upload buttons, folders, files, meter, account row", fixture: { docs: three, suggestions: F.suggestions, steps: [true, false, false] } },
  "side-collapsed": { title: "Files panel collapsed (the opener shows in the chat header)", fixture: { docs: three, suggestions: F.suggestions, initial: { sideOpen: false } } },
  "folder-scope": { title: "Viewing a folder: Files in Legal", fixture: { docs: three, scope: { kind: "folder", id: "f-legal" }, initial: { folderMenu: undefined } } },
  "file-scope": { title: "Chatting with one file (row selected)", fixture: { docs: three, suggestions: F.suggestions, scope: { kind: "doc", id: "d-vendor" } } },
  "new-folder": { title: "New folder field", fixture: { docs: three, suggestions: F.suggestions, initial: { creatingFolder: true } } },
  "file-menu": {
    title: "File menu (desktop popover; a bottom sheet under 768 px)",
    fixture: { docs: three, suggestions: F.suggestions, initial: { fileMenu: { docId: "d-msa", pos: POP } } },
  },
  "file-menu-unfiled": { title: "File menu, file not in a folder", fixture: { docs: three, suggestions: F.suggestions, initial: { fileMenu: { docId: "d-vendor", pos: { left: 284, top: 290 } } } } },
  "folder-menu": { title: "Folder menu (rename, delete)", fixture: { docs: three, scope: { kind: "folder", id: "f-legal" }, initial: { folderMenu: { folderId: "f-legal", pos: { left: 250, top: 180 } } } } },
  "account-menu": {
    title: "Account menu: avatar, email and usage, then Settings and Sign out (above the account row; a bottom sheet on phones)",
    fixture: { docs: three, ...CHAT, initial: { accountMenu: { up: true, left: 10, bottom: 60 } } },
  },
  "files-empty": {
    title: "Phone Files tab, new account: the empty state (Upload files, Try sample documents)",
    note: "Phone layout under 768 px; see phone-screens.",
    fixture: { docs: [], folders: [], usage: F.usage({ docs: 0, questions: 0, creditsLeft: 2000 }), steps: [false, false, false], initial: { tab: "files" } },
  },
  "files-list": {
    title: "Phone Files tab: folders as rows, files with type icons, one uploading and one failed, the add button",
    fixture: { docs: FILES_LIST, suggestions: F.suggestions, uploads: [F.runningUploads[0], F.failedUploads[0]], usage: F.usage({ docs: FILES_LIST.length }), ...CHAT, initial: { tab: "files" } },
  },
  "folder-view": {
    title: "Phone Files tab inside the Legal folder: back chevron, the folder's ⋯, its files",
    fixture: { docs: LEGAL_DOCS, scope: { kind: "folder", id: "f-legal" }, usage: F.usage({ docs: LEGAL_DOCS.length }), ...CHAT, initial: { tab: "files" } },
  },
  "folder-empty": {
    title: "Phone Files tab inside an empty folder",
    fixture: { docs: three, scope: { kind: "folder", id: "f-people" }, ...CHAT, initial: { tab: "files" } },
  },
  "upload-sheet": {
    title: "Phone Files tab: the add sheet (Upload files, Upload a folder, New folder)",
    fixture: { docs: FILES_LIST, suggestions: F.suggestions, usage: F.usage({ docs: FILES_LIST.length }), ...CHAT, initial: { tab: "files", addMenu: true } },
  },
  "chat-empty": {
    title: "Phone Chat tab, new chat: the greeting and starter questions",
    fixture: { docs: [F.msaV1, F.vendor], usage: F.usage({ docs: 2 }), steps: [true, false, false], initial: { tab: "chat" } },
  },
  "chat-answer": {
    title: "Phone Chat tab: a sourced answer with its citation chips, the composer above the tabs",
    fixture: { docs: three, scope: { kind: "folder", id: "f-legal" }, thread: [F.q1, F.a1], answerScopes: { a1: LEGAL }, steps: [true, true, true], ...CHAT, initial: { tab: "chat" } },
  },
  "chat-source": {
    title: "Phone Chat tab: the source sheet open over the answer",
    fixture: { docs: three, scope: { kind: "folder", id: "f-legal" }, thread: [F.q1, F.a1], answerScopes: { a1: LEGAL }, steps: [true, true, true], ...CHAT, initial: { tab: "chat", viewer: { messageId: "a1", n: 1 } } },
  },
  settings: {
    title: "Settings: Account, Usage, Appearance and the Danger zone (full screen on phones, a dialog wider)",
    fixture: { docs: three, ...CHAT, initial: { tab: "files", settings: true } },
  },
  "delete-account": {
    title: "Settings: the delete-account confirm on top",
    fixture: {
      docs: three,
      ...CHAT,
      initial: { tab: "files", settings: true },
      confirm: {
        title: "Delete your account?",
        body: "Your account, every document and folder, and the whole chat history are deleted permanently. This can't be undone.",
        confirmLabel: "Delete everything",
        danger: true,
      },
    },
  },
  "phone-screens": {
    title: "Phone redesign: every screen at 360 × 740 (add &theme=dark for dark)",
    note: "Drawn in phone-sized frames.",
    render: () => <PhoneFrames frames={PHONE_SCREENS.map((k) => small(k, k))} />,
  },
  "select-mode": {
    title: "Select mode: 3 files selected, the action bar over the list (Select all, Shift-click a range)",
    note: "Escape or Cancel leaves select mode. On phones a long press on a row starts it.",
    fixture: { docs: SELECT_DOCS, usage: F.usage({ docs: SELECT_DOCS.length }), initial: { tab: "files", select: SELECTED } },
  },
  "select-mode-phone": {
    title: "Phone: select mode with 3 selected (44 px checkboxes, the bar above the tabs, the last row clear of it)",
    note: "Drawn in phone-sized frames.",
    render: () => <PhoneFrames frames={[phone("select-mode", "3 selected"), small("select-mode", "3 selected"), small("select-delete", "Delete confirm")]} />,
  },
  "select-move": {
    title: "Select mode: Move 3 documents (the folder picker, with New folder)",
    fixture: { docs: SELECT_DOCS, usage: F.usage({ docs: SELECT_DOCS.length }), initial: { tab: "files", select: SELECTED, moveMany: SELECTED } },
  },
  "select-delete": {
    title: "Select mode: delete 3 documents confirm",
    fixture: {
      docs: SELECT_DOCS,
      usage: F.usage({ docs: SELECT_DOCS.length }),
      initial: { tab: "files", select: SELECTED },
      confirm: {
        title: "Delete 3 documents?",
        body: "Their text, versions, search index and any answers that quoted them are deleted for good.",
        confirmLabel: "Delete 3 documents",
        danger: true,
      },
    },
  },
  "select-toast": {
    title: "After a select-mode move: the toast with Undo",
    fixture: { docs: SELECT_DOCS, usage: F.usage({ docs: SELECT_DOCS.length }), initial: { tab: "files" }, toast: { text: "Moved 3 documents to Legal.", actions: [{ label: "Undo", primary: true }] } },
  },
  "move-sheet": { title: "Move to a folder (a bottom sheet on phones)", fixture: { docs: three, suggestions: F.suggestions, initial: { moveFor: "d-msa" } } },
  "delete-dialog": {
    title: "Delete confirm",
    fixture: {
      docs: three,
      confirm: { title: "Delete northwind-msa.pdf?", body: "Its text, every version, its search index and any answers that quoted it are deleted for good.", confirmLabel: "Delete document", danger: true },
    },
  },
  overview: { title: "Document overview", fixture: { docs: three, initial: { overviewFor: "d-msa" } } },
  "upload-single": {
    title: "Uploading one file",
    fixture: { docs: [F.msaV1], uploads: [{ id: "u1", name: "vendor-onboarding-notes.txt", stage: "sending", progress: 0.45, message: "Uploading" }] },
  },
  "upload-reading": {
    title: "Reading and indexing (the loader on the row)",
    fixture: { docs: [F.msaV1], uploads: [{ id: "u1", name: "vendor-onboarding-notes.txt", stage: "reading", progress: 1, message: "Reading and indexing" }] },
  },
  "upload-version": {
    title: "Uploading a new version (the file's own row)",
    fixture: { docs: [F.msaV1, F.vendor], uploads: [{ id: "u1", name: "northwind-msa.pdf", stage: "sending", progress: 0.62, message: "Uploading", targetId: "d-msa" }] },
  },
  "upload-shapes": { title: "A picture and a scanned PDF refused, a Hindi PDF with a warning", fixture: { docs: [F.msaV1, F.hindiPdf], uploads: F.refusedShapes, initial: { tab: "files" } } },
  "upload-failed": { title: "Failed upload with reason and Remove", fixture: { docs: [F.msaV1], uploads: [F.failedUploads[0]] } },
  "batch-running": {
    title: "Batch: Uploading 60 files, 12 of 60",
    fixture: {
      docs: F.bulkDocs.slice(0, 11),
      suggestions: F.bulkSuggestions,
      uploads: [...F.runningUploads, F.failedUploads[0]],
      batch: { total: 60, done: 11, failed: 1, skipped: 0, limit: 100, finished: false, pendingSuggestions: 11 },
      usage: F.usage({ docs: 11 }),
      initial: { tab: "files" },
    },
  },
  "batch-done": {
    title: "Batch finished: 58 of 60 ready · 2 failed",
    fixture: {
      docs: F.bulkDocs,
      suggestions: F.bulkSuggestions,
      uploads: F.failedUploads,
      batch: { total: 60, done: 58, failed: 2, skipped: 0, limit: 100, finished: true, pendingSuggestions: 58 },
      usage: F.usage({ docs: 58 }),
    },
  },
  "batch-skipped": {
    title: "Batch finished at the document limit",
    fixture: {
      docs: F.bulkDocs,
      batch: { total: 42, done: 42, failed: 0, skipped: 18, limit: 100, finished: true, pendingSuggestions: 0 },
      usage: F.usage({ docs: 100 }),
    },
  },
  "many-files": { title: "Many files: search box, Show more, scope menu search", fixture: { docs: F.bulkDocs, usage: F.usage({ docs: 58 }), initial: { scopeMenu: "composer" } } },
  "scope-menu-top": { title: "Header scope menu: This chat answers from", fixture: { docs: three, initial: { scopeMenu: "top" } } },
  "scope-menu-composer": { title: "Composer scope menu: Ask within", fixture: { docs: three, initial: { scopeMenu: "composer" } } },
  thinking: { title: "Answer stages with the loader, before text appears", fixture: { docs: three, thread: [{ ...F.q1, id: "pending" }], asking: true, stage: 2, steps: [true, false, false] } },
  streaming: {
    title: "Answer streaming in with a caret (reload to replay)",
    fixture: { docs: three, thread: [F.q1, F.a1], freshId: "a1", answerScopes: { a1: ALL3 }, steps: [true, true, false] },
  },
  answer: {
    title: "Sourced answer with its source in the viewer",
    fixture: { docs: three, thread: [F.q1, F.a1], answerScopes: { a1: LEGAL }, steps: [true, true, true], initial: { viewer: { messageId: "a1", n: 1 } } },
  },
  "answer-table": {
    title: "Answer as a table: 12 offer letters with CTC and pay, sources collapsed",
    fixture: { docs: F.offerDocs, thread: [F.qTable, F.aTable], answerScopes: { at: { phrase: "all documents", count: "12 docs", kind: "all" } }, steps: [true, true, true] },
  },
  "answer-first": {
    title: "First verified answer (seal glows) and the steps strip",
    fixture: { docs: three, thread: [F.q1, F.a1], answerScopes: { a1: ALL3 }, steps: [true, true, false], glowId: "a1" },
  },
  "not-found": { title: "Not found", fixture: { docs: three, thread: [F.q2, F.a2], steps: [true, true, true] } },
  declined: { title: "Declined (off-topic)", fixture: { docs: three, thread: [F.q3, F.a3], steps: [true, true, true] } },
  "sheet-over-chat": {
    title: "Earlier answer's closest passage in the viewer, a later answer below (the viewer covers it below 1200 px)",
    fixture: { docs: three, thread: [F.q2, F.a5Unverified, F.q1, F.a1], answerScopes: { a1: LEGAL }, steps: [true, true, true], initial: { viewer: { messageId: "a5", n: 1 } } },
  },
  unverified: { title: "Unverified: closest passages only", fixture: { docs: three, thread: [F.q2, F.a5Unverified], steps: [true, true, true] } },
  outdated: {
    title: "Answer from an older version, with Ask again",
    fixture: { docs: three, thread: [F.q1, F.a1Outdated], answerScopes: { a1old: LEGAL }, steps: [true, true, true] },
  },
  divider: {
    title: "Scope change divider: Now asking …",
    fixture: {
      docs: three,
      scope: { kind: "doc", id: "d-vendor" },
      thread: [F.q1, F.a1, { divider: "x", scope: { kind: "doc", id: "d-vendor" } }, F.q4, F.a4],
      answerScopes: { a1: ALL3, a4: { phrase: "vendor-onboarding-notes.txt", count: "1 file", kind: "doc" } },
      steps: [true, true, true],
    },
  },
  "slash-menu": { title: "Slash commands: / opens the command menu over the ask box", fixture: { docs: three, question: "/", steps: [true, false, false] } },
  "slash-filter": { title: "Slash commands: /co filters to Compare", fixture: { docs: three, question: "/co", steps: [true, false, false] } },
  "slash-picked": {
    title: "Slash commands: Compare picked, the question written in the ask box",
    fixture: { docs: three, question: "Compare these documents: where do they agree, and where do they differ?", steps: [true, false, false] },
  },
  "composer-typed": { title: "Composer with a question (send active)", fixture: { docs: three, question: "What uptime is promised?", steps: [true, false, false] } },
  "notice-daily-cap": { title: "Daily question cap reached", fixture: { docs: three, usage: F.usage({ questions: 50 }), thread: [F.q1, F.a1], steps: [true, true, true] } },
  "notice-credits": { title: "Out of AI credits", fixture: { docs: three, usage: F.usage({ creditsLeft: 10 }), thread: [F.q1, F.a1], steps: [true, true, true] } },
  "notice-error": { title: "Ask failed (rate limit)", fixture: { docs: three, thread: [F.q1, F.a1], error: "Too many questions at once. Wait a moment and ask again.", steps: [true, true, true] } },
  "demo-mode": { title: "Demo mode (no AI key on the server)", fixture: { docs: three, answers: false } },
  toast: {
    title: "Toast with actions",
    fixture: { docs: three, toast: { text: "vendor-onboarding-notes.txt is ready.", actions: [{ label: "Chat with this file", primary: true }, { label: "Keep All documents" }] } },
  },
  "toast-undo": { title: "Toast after filing a batch", fixture: { docs: F.bulkDocs, usage: F.usage({ docs: 58 }), toast: { text: "Filed 58 files into 3 folders.", actions: [{ label: "Undo", primary: true }] } } },
  "shell-phone": {
    title: "Phone: main panel full width and height (no inset, radius or shadow), tabs below",
    render: () => <PhoneFrames frames={[phone("tab-chat", "Chat tab"), small("batch-running", "Uploading a batch (Files tab)")]} />,
  },
};

export function build(fx: Fixture): AppViewProps {
  const docs = fx.docs ?? [];
  const scope = fx.scope ?? { kind: "all" };
  const thread: ThreadItem[] = (fx.thread ?? []).map((t, i) =>
    "divider" in t
      ? { kind: "divider", id: `d${i}`, text: `Now asking ${scopeInfo(t.scope, docs, F.folders).phrase}`, dot: scopeInfo(t.scope, docs, F.folders).dot }
      : { kind: "message", message: t },
  );
  return {
    user: F.user,
    features: { ...F.features, answers: fx.answers ?? true },
    usage: fx.usage ?? F.usage({ docs: docs.length }),
    documents: docs,
    folders: fx.folders ?? F.folders,
    folderLimit: 20,
    scope,
    uploads: fx.uploads ?? [],
    suggestions: fx.suggestions ?? new Map(),
    leaving: new Set(),
    batch: fx.batch ?? null,
    thread,
    chats: fx.chats ?? [],
    chatsMore: fx.chatsMore ?? 0,
    activeChatId: fx.activeChatId ?? null,
    freshId: fx.freshId ?? null,
    answerScopes: fx.answerScopes ?? {},
    glowId: fx.glowId ?? null,
    asking: fx.asking ?? false,
    stage: fx.stage ?? 0,
    question: fx.question ?? "",
    error: fx.error ?? null,
    askWait: 0,
    steps: fx.steps ?? [docs.length > 0, false, false],
    confirmOpen: !!fx.confirm,
    confirmDialog: fx.confirm ? <ConfirmDialog open request={fx.confirm} onCancel={noop} onConfirm={noop} /> : undefined,
    toastView: fx.toast ? <ToastView open onDismiss={noop} toast={{ text: fx.toast.text, tone: "neutral", actions: (fx.toast.actions ?? []).map((a) => ({ ...a, onClick: noop })) }} /> : undefined,
    initial: fx.initial,
    onScope: noop,
    onChooseScopeAll: noop,
    onNewChat: noop,
    onOpenChat: noop,
    onRenameChat: noop,
    onDeleteChat: noop,
    onPickFile: noop,
    onPickFolder: noop,
    onQuestion: noop,
    onAsk: noop,
    onLoadSamples: noop,
    onSampleRevision: noop,
    onMove: noop,
    onMoveMany: noop,
    onCreateFolderAndMove: noop,
    onDeleteMany: noop,
    onCreateFolder: noop,
    onRenameFolder: noop,
    onDeleteFolder: noop,
    onAccept: noop,
    onFileAll: noop,
    onDismissBatch: noop,
    onRemoveUpload: noop,
    onPickVersion: noop,
    onDelete: noop,
    onDropFiles: noop,
    onSignOut: noop,
    onDeleteAccount: noop,
    onSourceOpened: noop,
    onRevealed: noop,
  };
}


/**
 * ?slow=N plays every animation and transition N times slower (2 to 20), so screenshots taken one
 * after another catch the frames in between. For checking motion only; the app never uses it.
 */
function SlowMotion({ factor }: { factor: number }) {
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      for (const a of document.getAnimations()) if (a.playbackRate === 1) a.playbackRate = 1 / factor;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [factor]);
  return null;
}

export function StatesClient() {
  const params = useSearchParams();
  const name = params.get("s");
  const slowRaw = Number(params.get("slow"));
  const slow = Number.isFinite(slowRaw) && slowRaw >= 2 && slowRaw <= 20 ? slowRaw : null;
  // Inside a phone frame the "All states" link is left out.
  const framed = params.get("frame") === "1";
  const state = name ? STATES[name] : undefined;
  if (!state) {
    return (
      <main style={sx("max-width: 720px; margin: 0 auto; padding: 48px 24px; font-size: 14px; line-height: 1.6")}>
        <h1 style={{ ...sx("margin: 0; font-weight: 400; font-size: 36px; letter-spacing: -0.01em"), fontFamily: "var(--font-serif)" }}>UI states</h1>
        <p style={sx("margin: 8px 0 24px; color: var(--c-6e6a64)")}>
          Each link renders the real components with made-up data, for checking against the prototype. Nothing calls the API. Phone layouts apply below 768 px wide.
          {name && ` There is no state called "${name}".`}
        </p>
        <ol style={sx("margin: 0; padding-left: 22px")}>
          {Object.entries(STATES).map(([key, s]) => (
            <li key={key} style={sx("margin: 3px 0")}>
              <Link href={`/states?s=${key}`}>{s.title}</Link> <code style={sx("color: var(--c-6e6a64); font-size: 12px")}>?s={key}</code>
              {s.note && <span style={sx("color: var(--c-6e6a64)")}> · {s.note}</span>}
            </li>
          ))}
        </ol>
      </main>
    );
  }
  // Keyed by name so switching states starts each one fresh.
  return (
    <div key={name}>
      {slow && <SlowMotion factor={slow} />}
      {state.render ? state.render() : <AppView {...build(state.fixture ?? {})} />}
      {!framed && (
        <Link
          href="/states"
          style={sx(
            "position: fixed; right: 10px; bottom: 10px; z-index: 80; font-size: 11px; color: var(--c-6e6a64); background: var(--c-ffffff); border: 1px solid var(--c-e7e4de); border-radius: 99px; padding: 3px 10px; text-decoration: none; opacity: .85",
          )}
        >
          All states
        </Link>
      )}
    </div>
  );
}
