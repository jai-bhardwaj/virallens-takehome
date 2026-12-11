"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { reducedMotionNow } from "@/lib/motion";
import { scopeInfo, scopeItems } from "@/lib/scope";
import { sx } from "@/lib/sx";
import type { DocumentInfo, Features, Folder, Message, Scope, Usage, User } from "@/lib/types";
import { MoveSheet, OverviewDialog } from "./Dialogs";
import { CheckIcon, ChevronIcon, PlusIcon, SendIcon, SidebarIcon } from "./icons";
import { type AnswerScope, MessageView, ScopeDivider, Thinking } from "./MessageView";
import { ScopeMenu } from "./ScopeMenu";
import { type BatchView, type FolderSuggestionView, Sidebar, type UploadItem } from "./Sidebar";
import { PopMenu, type PopItem, popPosition, type PopPos, shortWait } from "./ui";

const MOBILE = "(max-width: 767px)";
export function useIsPhone() {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(MOBILE);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(MOBILE).matches,
    () => false,
  );
}

export type ThreadItem = { kind: "message"; message: Message } | { kind: "divider"; id: string; text: string; dot: React.CSSProperties };

export const STARTERS = ["What is the notice period for termination?", "Summarise the pricing table.", "What uptime is promised?", "Where should invoices be sent?"];
export const STAGES = ["Searching your documents", "Reading the best passages", "Checking every quote against the file"];
export const SAMPLE_CONTRACT = "northwind-msa.pdf";

const STEP_META = [
  ["Upload", "Add a file or try the samples.", "Upload"],
  ["Ask", "Ask in plain words.", "Ask"],
  ["See the source", "Click a number to open the passage.", "Open a source"],
] as const;

function checkStyle(done: boolean): React.CSSProperties {
  return sx(
    "width: 16px; height: 16px; border-radius: 99px; display: inline-flex; align-items: center; justify-content: center; transition: all .4s var(--spring); " +
      (done ? "background: #17695A; color: #fff; transform: scale(1)" : "background: transparent; color: transparent; border: 1px solid #D9D5CD; transform: scale(.9)"),
  );
}

type Menu = { kind: "file"; doc: DocumentInfo; pos: PopPos } | { kind: "folder"; folder: Folder; pos: PopPos } | { kind: "account"; pos: PopPos };

/** UI state a fixture can open, for the /states page. */
export interface AppViewInitial {
  sideOpen?: boolean;
  drawer?: boolean;
  scopeMenu?: "top" | "composer" | null;
  scopeQuery?: string;
  fileMenu?: { docId: string; pos: PopPos };
  folderMenu?: { folderId: string; pos: PopPos };
  accountMenu?: PopPos;
  moveFor?: string;
  overviewFor?: string;
  creatingFolder?: boolean;
  openSources?: Record<string, number>;
}

export interface AppViewProps {
  user: User;
  features: Features;
  usage: Usage | null;
  documents: DocumentInfo[];
  folders: Folder[];
  folderLimit: number;
  scope: Scope;
  uploads: UploadItem[];
  suggestions: Map<string, FolderSuggestionView>;
  leaving: Set<string>;
  batch: BatchView | null;
  thread: ThreadItem[];
  freshId: string | null;
  answerScopes: Record<string, AnswerScope>;
  glowId: string | null;
  asking: boolean;
  stage: number;
  question: string;
  error: string | null;
  /** Seconds before another question may be sent (rate limit), 0 when free. */
  askWait: number;
  /** [uploaded, asked, opened a source]. */
  steps: [boolean, boolean, boolean];
  confirmOpen?: boolean;
  confirmDialog?: React.ReactNode;
  toastView?: React.ReactNode;
  initial?: AppViewInitial;
  /** Forces the phone layout (for fixtures); otherwise the window width decides. */
  phone?: boolean;
  composerRef?: React.Ref<HTMLTextAreaElement>;
  onScope: (scope: Scope) => void;
  onNewChat: () => void;
  onPickFile: () => void;
  onPickFolder: () => void;
  onQuestion: (q: string) => void;
  onAsk: (q: string) => void;
  onLoadSamples: () => void;
  onSampleRevision: () => void;
  onMove: (documentId: string, folderId: string | null) => void;
  onCreateFolder: (name: string, moveDocumentId?: string) => void;
  onRenameFolder: (folder: Folder, name: string) => void;
  onDeleteFolder: (folder: Folder) => void;
  onAccept: (doc: DocumentInfo, s: FolderSuggestionView) => void;
  onFileAll: () => void;
  onDismissBatch: () => void;
  onRemoveUpload: (id: string) => void;
  onPickVersion: (doc: DocumentInfo) => void;
  onDelete: (doc: DocumentInfo) => void;
  onDropFiles: (files: FileList) => void;
  onSignOut: () => void;
  onDeleteAccount: () => void;
  onSourceOpened: () => void;
  onRevealed: (id: string) => void;
  onChooseScopeAll: () => void;
}

export function AppView({ composerRef, ...p }: AppViewProps) {
  const { documents, folders, scope, thread, usage, initial } = p;
  const phoneNow = useIsPhone();
  const isPhone = p.phone ?? phoneNow;
  const [sideOpen, setSideOpen] = useState(initial?.sideOpen ?? true);
  const [drawer, setDrawer] = useState(initial?.drawer ?? false);
  const [scopeMenu, setScopeMenu] = useState<"top" | "composer" | null>(initial?.scopeMenu ?? null);
  const [scopeQ, setScopeQ] = useState(initial?.scopeQuery ?? "");
  const [menu, setMenu] = useState<Menu | null>(() => {
    if (initial?.fileMenu) {
      const doc = documents.find((d) => d.id === initial.fileMenu!.docId);
      if (doc) return { kind: "file", doc, pos: initial.fileMenu.pos };
    }
    if (initial?.folderMenu) {
      const folder = folders.find((f) => f.id === initial.folderMenu!.folderId);
      if (folder) return { kind: "folder", folder, pos: initial.folderMenu.pos };
    }
    if (initial?.accountMenu) return { kind: "account", pos: initial.accountMenu };
    return null;
  });
  // Kept after the menu closes so it can fade out with its content.
  const [lastMenu, setLastMenu] = useState<Menu | null>(menu);
  const [moveForId, setMoveForId] = useState<string | null>(initial?.moveFor ?? null);
  const [moveDoc, setMoveDoc] = useState<DocumentInfo | null>(() => documents.find((d) => d.id === initial?.moveFor) ?? null);
  const [overviewId, setOverviewId] = useState<string | null>(initial?.overviewFor ?? null);
  const [overviewDoc, setOverviewDoc] = useState<DocumentInfo | null>(() => documents.find((d) => d.id === initial?.overviewFor) ?? null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(initial?.creatingFolder ?? false);
  const [openSources, setOpenSources] = useState<Record<string, number>>(initial?.openSources ?? {});
  const topAnchor = useRef<HTMLDivElement>(null);
  const threadEl = useRef<HTMLDivElement>(null);
  const composerAnchor = useRef<HTMLDivElement>(null);

  const openMenu = (m: Menu) => {
    setMenu(m);
    setLastMenu(m);
  };
  const closeMenu = () => setMenu(null);
  const openMove = (d: DocumentInfo) => {
    setMoveForId(d.id);
    setMoveDoc(d);
  };
  const closeMove = () => setMoveForId(null);
  const closeOverview = () => setOverviewId(null);
  const closeScopeMenu = () => setScopeMenu(null);

  // As in the prototype, the thread follows new messages and the stage line to the bottom.
  const threadLength = thread.length;
  useEffect(() => {
    const el = threadEl.current;
    if (el && threadLength) el.scrollTo({ top: el.scrollHeight, behavior: reducedMotionNow() ? "auto" : "smooth" });
  }, [threadLength, p.asking]);

  // Escape closes the phone drawer.
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawer(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawer]);

  const info = scopeInfo(scope, documents, folders);
  const hasDocs = documents.length > 0;
  const allSteps = p.steps.every(Boolean);
  const empty = thread.length === 0;
  const busyUploads = p.uploads.some((u) => u.stage !== "done" && u.stage !== "error");
  const credits = usage?.credits;
  const creditsOut = !!credits && !credits.unlimited && credits.left !== null && credits.left < credits.perQuestion;
  const dailyCapReached = !!usage && usage.questionsToday.used >= usage.questionsToday.limit;
  const scopeEmpty = hasDocs && info.n === 0;
  const blocked = p.askWait > 0 || dailyCapReached || creditsOut || scopeEmpty;
  const canSend = !!p.question.trim() && !p.asking && !blocked;
  const maxChars = usage?.maxQuestionChars ?? 2000;
  const revealing = p.freshId !== null && thread.some((t) => t.kind === "message" && t.message.id === p.freshId);
  const items = scopeItems(scope, documents, folders, scopeQ);
  const scopeSearchOn = documents.length > 8;
  const pickScope = (s: Scope) => {
    setScopeMenu(null);
    setScopeQ("");
    setDrawer(false);
    p.onScope(s);
  };
  const toggleSide = () => (isPhone ? setDrawer((d) => !d) : setSideOpen((o) => !o));
  const sheetOpen = isPhone && Object.values(openSources).some(Boolean);
  const modalOpen = !!moveForId || !!overviewId || !!p.confirmOpen;
  const notice = noticeText();

  function noticeText(): { text: string; tone: "amber" | "plain"; action?: { label: string; onClick: () => void } } | null {
    if (p.error) return { text: p.error + (p.askWait > 0 && p.askWait < 90 ? ` (${shortWait(p.askWait)} left)` : ""), tone: "amber" };
    if (dailyCapReached && usage) {
      const at = new Date(usage.questionsToday.resetsAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      return { text: `You've used all ${usage.questionsToday.limit} questions for today. You can ask again at ${at}.`, tone: "amber" };
    }
    if (creditsOut && credits) {
      const at = new Date(credits.resetsAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
      return { text: `You've used your AI credits for this ${credits.period}. They reset on ${at}. Your documents and past answers are still here.`, tone: "amber" };
    }
    if (scopeEmpty) return { text: `${info.name} has no documents yet. Move some in, or ask all documents.`, tone: "plain", action: { label: "Ask all documents", onClick: p.onChooseScopeAll } };
    return null;
  }

  const fileMenuItems = (d: DocumentInfo): PopItem[] => {
    const folder = d.folderId ? folders.find((f) => f.id === d.folderId) : undefined;
    const sample = d.name === SAMPLE_CONTRACT && d.currentVersion === 1;
    return [
      { label: "Chat with this file", icon: "chat", onSelect: () => pickScope({ kind: "doc", id: d.id }) },
      { label: folder ? "Move to another folder" : "Move to a folder", icon: "move", hint: folder?.name, onSelect: () => openMove(d) },
      { label: "Upload new version", icon: "up", hint: `v${d.currentVersion + 1}`, onSelect: () => p.onPickVersion(d) },
      ...(sample ? [{ label: "Use the sample revision", icon: "up" as const, hint: "v2", onSelect: p.onSampleRevision }] : []),
      ...(d.currentVersion > 1
        ? [{ label: d.currentVersion === 2 ? "v1 replaced, text deleted" : `v1–v${d.currentVersion - 1} replaced, text deleted`, icon: "info" as const, hint: `v${d.currentVersion}`, info: true }]
        : []),
      ...(p.features.answers || d.summary
        ? [
            {
              label: "Read the overview",
              icon: "info" as const,
              hint: d.summary ? undefined : "writing",
              onSelect: () => {
                setOverviewId(d.id);
                setOverviewDoc(d);
              },
            },
          ]
        : []),
      { label: "Delete…", icon: "del", danger: true, divider: true, onSelect: () => p.onDelete(d) },
    ];
  };

  const shown = menu ?? lastMenu;
  const popItems: PopItem[] = !shown
    ? []
    : shown.kind === "file"
      ? fileMenuItems(shown.doc)
      : shown.kind === "folder"
        ? [
            { label: "Rename", icon: "edit", onSelect: () => setRenaming(shown.folder.id) },
            { label: "Delete folder…", icon: "del", danger: true, divider: true, onSelect: () => p.onDeleteFolder(shown.folder) },
          ]
        : [
            ...(usage
              ? [
                  { label: `${usage.documents.used} of ${usage.documents.limit} documents`, icon: "info" as const, info: true },
                  {
                    label: usage.credits.unlimited || usage.credits.left === null ? "Unlimited AI credits" : `${usage.credits.left} AI credits left`,
                    icon: "chat" as const,
                    info: true,
                  },
                ]
              : []),
            { label: "Delete account and all data…", icon: "del", danger: true, divider: !!usage, onSelect: p.onDeleteAccount },
            { label: "Sign out", icon: "out", divider: true, onSelect: p.onSignOut },
          ];
  const popTitle = !shown ? "" : shown.kind === "file" ? shown.doc.name : shown.kind === "folder" ? shown.folder.name : p.user.email;

  const steps = STEP_META.map((m, i) => ({ title: m[0], body: m[1], short: m[2], done: p.steps[i] }));
  const next = p.steps.indexOf(false);

  return (
    <div style={sx("min-height: 640px; height: 100dvh; color: #1D1C1A; font-size: 14px; background: #F4F2EE")}>
      <div className="screen" style={sx("height: 100%; display: flex")} inert={modalOpen}>
        {drawer && <button type="button" className="scrim fade" aria-label="Close sidebar" onClick={() => setDrawer(false)} style={sx("border: 0; padding: 0")} />}
        <Sidebar
          open={sideOpen}
          drawer={drawer}
          isPhone={isPhone}
          email={p.user.email}
          documents={documents}
          folders={folders}
          folderLimit={p.folderLimit}
          scope={scope}
          uploads={p.uploads}
          suggestions={p.suggestions}
          leaving={p.leaving}
          usage={usage}
          batch={p.batch}
          menuFor={menu?.kind === "file" ? menu.doc.id : null}
          folderMenuFor={menu?.kind === "folder" ? menu.folder.id : null}
          creatingFolder={creatingFolder}
          onCreatingFolder={setCreatingFolder}
          renamingFolder={renaming}
          onRenamingFolder={setRenaming}
          onToggleSide={toggleSide}
          onNewChat={() => {
            setDrawer(false);
            p.onNewChat();
          }}
          onPickFile={() => {
            setDrawer(false);
            p.onPickFile();
          }}
          onPickFolder={() => {
            setDrawer(false);
            p.onPickFolder();
          }}
          onScope={pickScope}
          onFileMenu={(doc, rect) => openMenu({ kind: "file", doc, pos: popPosition(rect) })}
          onFolderMenu={(folder, rect) => openMenu({ kind: "folder", folder, pos: popPosition(rect) })}
          onAccountMenu={(rect) => openMenu({ kind: "account", pos: { up: true, left: Math.max(8, rect.left), bottom: Math.max(8, window.innerHeight - rect.top + 6) } })}
          onAccept={p.onAccept}
          onMove={(id, folderId) => p.onMove(id, folderId)}
          onLongPress={openMove}
          onRemoveUpload={p.onRemoveUpload}
          onFileAll={p.onFileAll}
          onDismissBatch={p.onDismissBatch}
          onCreateFolder={(name) => p.onCreateFolder(name)}
          onRenameFolder={p.onRenameFolder}
          onDropFiles={p.onDropFiles}
          onSignOut={p.onSignOut}
        />

        {/* The floating panel: inset from the window on a tinted page (full-bleed on phones, see .panel). */}
        <main className="panel" style={sx("flex: 1; min-width: 0; display: flex; flex-direction: column; padding-top: var(--safe-top)")}>
          <div style={sx("height: 52px; flex: none; display: flex; align-items: center; justify-content: space-between; padding: 0 12px")}>
            <div style={sx("display: flex; align-items: center; gap: 4px; min-width: 0")}>
              {(!sideOpen || isPhone) && (
                <button
                  type="button"
                  className="btn fade tap"
                  onClick={toggleSide}
                  aria-label="Open sidebar"
                  aria-expanded={isPhone ? drawer : sideOpen}
                  style={sx(
                    "width: 32px; height: 32px; border: 0; background: transparent; border-radius: 8px; color: #6E6A64; display: inline-flex; align-items: center; justify-content: center",
                  )}
                >
                  <SidebarIcon />
                </button>
              )}
              <div ref={topAnchor} style={sx("position: relative; min-width: 0")}>
                <button
                  type="button"
                  className="btn scopebtn tap"
                  onClick={() => setScopeMenu((m) => (m === "top" ? null : "top"))}
                  aria-haspopup="menu"
                  aria-expanded={scopeMenu === "top"}
                  aria-label={`Chat scope: ${info.name}. Change scope`}
                  style={sx(
                    "height: 34px; border: 0; background: transparent; border-radius: 10px; padding: 0 10px; display: inline-flex; align-items: center; gap: 8px; max-width: 62vw",
                  )}
                >
                  <span style={info.dot} />
                  <span style={sx("font-size: 14px; font-weight: 600; color: #1D1C1A; white-space: nowrap; overflow: hidden; text-overflow: ellipsis")}>{info.name}</span>
                  <span style={sx("font-size: 12.5px; color: #6E6A64; white-space: nowrap")}>· {info.count}</span>
                  <ChevronIcon />
                </button>
                <ScopeMenu
                  open={scopeMenu === "top"}
                  heading="This chat answers from"
                  placement="below"
                  items={items}
                  searchOn={scopeSearchOn}
                  query={scopeQ}
                  onQuery={setScopeQ}
                  onPick={pickScope}
                  onClose={closeScopeMenu}
                  anchor={topAnchor}
                />
              </div>
            </div>
            {!empty && (
              <button
                type="button"
                className="btn fade tap"
                onClick={p.onNewChat}
                aria-label="New chat"
                style={sx(
                  "height: 32px; border: 1px solid #E7E4DE; background: #fff; border-radius: 9px; padding: 0 10px; font-size: 12.5px; color: #4A4743; display: inline-flex; align-items: center; justify-content: center; gap: 6px; flex: none",
                )}
              >
                <PlusIcon size={14} width={1.9} />
                <span className="wide">New chat</span>
              </button>
            )}
          </div>

          <div ref={threadEl} style={sx("flex: 1; overflow-y: auto; padding: 0 20px")}>
            {!p.features.answers && (
              <div
                style={sx(
                  "max-width: 680px; margin: 4px auto 12px; display: flex; gap: 10px; align-items: center; font-size: 12.5px; color: #8A5A0B; background: #FBF3E2; border: 1px solid #F1DFB8; border-radius: 10px; padding: 7px 12px",
                )}
              >
                <span style={sx("font-weight: 600")}>Demo mode</span>
                No AI key is set on this server, so you&apos;ll see the best-matching passages instead of written answers.
              </div>
            )}
            {empty && (
              <div className="rise" style={sx("max-width: 640px; margin: 0 auto; padding-top: 16vh; text-align: center")}>
                <h2 style={{ ...sx("margin: 0; font-weight: 400; font-size: 44px; line-height: 1.05; letter-spacing: -0.01em"), fontFamily: "var(--font-serif)" }}>
                  {hasDocs ? "What would you like to know?" : "Ask your documents anything."}
                </h2>
                <p style={sx("margin: 12px auto 0; max-width: 460px; color: #6E6A64; line-height: 1.6; text-wrap: balance")}>
                  {hasDocs
                    ? "Answers use only your documents and quote the exact passage."
                    : "Upload a PDF, Word file, text, Markdown or CSV. Every answer shows the passage it came from, and if your documents don't say, you're told so."}
                </p>
                {!allSteps && (
                  <div className="steps" style={sx("margin: 28px auto 0; max-width: 520px; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; text-align: left")}>
                    {steps.map((sp, i) => (
                      <div
                        key={sp.title}
                        className={`rise d${i + 2}`}
                        style={sx(
                          `border-radius: 14px; padding: 12px; transition: all .4s var(--spring); border: 1px solid ${i === next ? "#1D1C1A" : "#E7E4DE"}; background: ${sp.done ? "#F4F2EE" : "#fff"}${i === next ? "; box-shadow: 0 0 0 1px #1D1C1A" : ""}`,
                        )}
                      >
                        <div style={sx("display: flex; align-items: center; justify-content: space-between")}>
                          <span style={sx("font: 500 11px var(--font-mono); color: #6E6A64")}>0{i + 1}</span>
                          <span style={checkStyle(sp.done)}>
                            <CheckIcon size={10} />
                          </span>
                        </div>
                        <div style={sx("margin-top: 10px; font-size: 13.5px; font-weight: 500")}>{sp.title}</div>
                        <div style={sx("margin-top: 2px; font-size: 12px; color: #6E6A64; line-height: 1.45")}>{sp.body}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div style={sx("max-width: 680px; margin: 0 auto; padding: 8px 0 24px; display: flex; flex-direction: column; gap: 28px")}>
              {thread.map((t, i) => {
                if (t.kind === "divider") return <ScopeDivider key={t.id} text={t.text} dot={t.dot} />;
                const m = t.message;
                const before = thread.slice(0, i).reverse().find((x) => x.kind === "message" && x.message.role === "user");
                const question = before?.kind === "message" ? before.message.content : null;
                return (
                  <MessageView
                    key={m.id}
                    message={m}
                    fresh={m.id === p.freshId}
                    scope={p.answerScopes[m.id]}
                    open={openSources[m.id] ?? 0}
                    glow={p.glowId === m.id}
                    phone={isPhone}
                    onToggleSource={(n) => {
                      setOpenSources((o) => ({ ...o, [m.id]: o[m.id] === n ? 0 : n }));
                      p.onSourceOpened();
                    }}
                    onAskAgain={question ? () => p.onAsk(question) : undefined}
                    onRevealed={() => p.onRevealed(m.id)}
                  />
                );
              })}
              {p.asking && !revealing && <Thinking text={STAGES[Math.min(p.stage, STAGES.length - 1)]} />}
            </div>
          </div>

          <div style={sx("flex: none; padding: 0 12px calc(14px + env(safe-area-inset-bottom))")}>
            <div style={sx("max-width: 680px; margin: 0 auto")}>
              {!empty && !allSteps && (
                <div className="rise" style={sx("margin-bottom: 10px; display: flex; justify-content: center; gap: 14px; font-size: 12px; color: #6E6A64")}>
                  {steps.map((sp) => (
                    <span key={sp.title} style={sx("display: inline-flex; align-items: center; gap: 6px")}>
                      <span style={checkStyle(sp.done)}>
                        <CheckIcon size={10} />
                      </span>
                      {sp.short}
                    </span>
                  ))}
                </div>
              )}
              {notice && (
                <div
                  role="status"
                  className="rise"
                  style={sx(
                    notice.tone === "amber"
                      ? "margin-bottom: 10px; display: flex; gap: 10px; align-items: center; font-size: 12.5px; line-height: 1.5; color: #8A5A0B; background: #FBF3E2; border: 1px solid #F1DFB8; border-radius: 10px; padding: 7px 12px"
                      : "margin-bottom: 10px; display: flex; gap: 10px; align-items: center; font-size: 12.5px; line-height: 1.5; color: #4A4743; background: #fff; border: 1px solid #E7E4DE; border-radius: 10px; padding: 7px 8px 7px 12px",
                  )}
                >
                  <span style={sx("flex: 1")}>{notice.text}</span>
                  {notice.action && (
                    <button
                      type="button"
                      className="btn"
                      onClick={notice.action.onClick}
                      style={sx("height: 26px; flex: none; border: 1px solid #E7E4DE; background: #fff; border-radius: 7px; padding: 0 10px; font-size: 12px; color: #1D1C1A")}
                    >
                      {notice.action.label}
                    </button>
                  )}
                </div>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (canSend) p.onAsk(p.question);
                }}
                style={sx(
                  "background: #fff; border: 1px solid #E7E4DE; border-radius: 22px; padding: 10px 10px 10px 18px; box-shadow: 0 1px 2px rgba(29,28,26,.04), 0 16px 40px -24px rgba(29,28,26,.18)",
                )}
              >
                <label style={sx("display: block")}>
                  <span className="srOnly">Your question</span>
                  <textarea
                    ref={composerRef}
                    rows={1}
                    className="ask"
                    value={p.question}
                    maxLength={maxChars}
                    onChange={(e) => p.onQuestion(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        if (canSend) p.onAsk(p.question);
                      }
                    }}
                    placeholder={hasDocs ? "Ask about your documents" : "Upload a document first, then ask"}
                    style={sx(
                      "display: block; width: 100%; resize: none; border: 0; outline: none; background: transparent; font: inherit; font-size: 15px; line-height: 1.5; padding: 6px 0; color: #1D1C1A; min-height: 34px; max-height: 180px; field-sizing: content",
                    )}
                  />
                </label>
                <div ref={composerAnchor} style={sx("display: flex; align-items: center; justify-content: space-between; margin-top: 4px; position: relative")}>
                  <ScopeMenu
                    open={scopeMenu === "composer"}
                    heading="Ask within"
                    placement="above"
                    items={items}
                    searchOn={scopeSearchOn}
                    query={scopeQ}
                    onQuery={setScopeQ}
                    onPick={pickScope}
                    onClose={closeScopeMenu}
                    anchor={composerAnchor}
                  />
                  <div style={sx("display: flex; gap: 6px; align-items: center; min-width: 0")}>
                    <button
                      type="button"
                      className="btn tap"
                      onClick={p.onPickFile}
                      aria-label="Upload a document"
                      style={sx(
                        "width: 32px; height: 32px; flex: none; border: 1px solid #E7E4DE; background: #fff; border-radius: 99px; color: #4A4743; display: inline-flex; align-items: center; justify-content: center",
                      )}
                    >
                      <PlusIcon size={15} />
                    </button>
                    <button
                      type="button"
                      className="btn tap chip"
                      onClick={() => setScopeMenu((m) => (m === "composer" ? null : "composer"))}
                      aria-haspopup="menu"
                      aria-expanded={scopeMenu === "composer"}
                      aria-label={`Asking ${info.name}, ${info.count}. Change what to ask`}
                      style={sx(
                        "height: 32px; min-width: 0; border: 1px solid #E7E4DE; background: #fff; border-radius: 99px; padding: 0 12px; display: inline-flex; align-items: center; gap: 7px; font-size: 12.5px; color: #1D1C1A",
                      )}
                    >
                      <span className="wide" style={sx("color: #6E6A64")}>
                        Asking
                      </span>
                      <span style={info.dot} />
                      <span style={sx("max-width: 34vw; white-space: nowrap; overflow: hidden; text-overflow: ellipsis")}>{info.name}</span>
                      <span className="wide" style={sx("color: #6E6A64; white-space: nowrap")}>
                        · {info.count}
                      </span>
                      <ChevronIcon size={12} />
                    </button>
                  </div>
                  <button
                    type="submit"
                    className="btn"
                    aria-label="Ask"
                    disabled={!canSend}
                    title={p.askWait > 0 ? `You can ask again in ${shortWait(p.askWait)}` : undefined}
                    style={sx(
                      `width: 34px; height: 34px; flex: none; border: 0; border-radius: 99px; display: inline-flex; align-items: center; justify-content: center; color: #FAF9F6; background: ${canSend ? "#1D1C1A" : "#C9C4BB"}`,
                    )}
                  >
                    <SendIcon />
                  </button>
                </div>
              </form>
              {empty && documents.some((d) => d.name === SAMPLE_CONTRACT) && (
                <div className="rise starters" style={sx("margin-top: 16px; display: flex; flex-wrap: wrap; gap: 8px; justify-content: center")}>
                  {STARTERS.map((label) => (
                    <button
                      key={label}
                      type="button"
                      className="btn chip"
                      disabled={blocked}
                      onClick={() => p.onAsk(label)}
                      style={sx("height: 34px; border: 1px solid #E7E4DE; background: #FAF9F6; border-radius: 99px; padding: 0 14px; font-size: 13px; color: #4A4743")}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {empty && !hasDocs && !busyUploads && (
                <div className="rise" style={sx("margin-top: 16px; display: flex; flex-wrap: wrap; gap: 8px; justify-content: center")}>
                  <button
                    type="button"
                    className="btn chip"
                    onClick={p.onLoadSamples}
                    style={sx("height: 36px; border: 1px solid #E7E4DE; background: #FAF9F6; border-radius: 99px; padding: 0 16px; font-size: 13px; color: #1D1C1A")}
                  >
                    Try with sample documents
                  </button>
                  <button
                    type="button"
                    className="btn chip"
                    onClick={p.onPickFile}
                    style={sx("height: 36px; border: 1px solid #E7E4DE; background: #FAF9F6; border-radius: 99px; padding: 0 16px; font-size: 13px; color: #4A4743")}
                  >
                    Upload your own
                  </button>
                  <button
                    type="button"
                    className="btn chip"
                    onClick={p.onPickFolder}
                    style={sx("height: 36px; border: 1px solid #E7E4DE; background: #FAF9F6; border-radius: 99px; padding: 0 16px; font-size: 13px; color: #4A4743")}
                  >
                    Upload a folder
                  </button>
                </div>
              )}
              <p className="wide" style={sx("margin: 10px 0 0; text-align: center; font-size: 11.5px; color: #6E6A64")}>
                Answers come only from your documents, and every quote is checked against the file.
                {p.question.length > maxChars * 0.9 ? ` ${p.question.length} of ${maxChars} characters.` : ""}
              </p>
            </div>
          </div>
        </main>
      </div>

      {sheetOpen && <button type="button" className="sheetscrim fade" aria-label="Close source" onClick={() => setOpenSources({})} />}
      <PopMenu open={!!menu} pos={shown?.pos ?? null} title={popTitle} items={popItems} onClose={closeMenu} />
      <MoveSheet
        doc={moveDoc}
        open={!!moveForId}
        folders={folders}
        folderLimit={p.folderLimit}
        onMove={(folderId) => {
          if (moveDoc) p.onMove(moveDoc.id, folderId);
          closeMove();
        }}
        onCreate={(name) => {
          if (moveDoc) p.onCreateFolder(name, moveDoc.id);
          closeMove();
        }}
        onClose={closeMove}
      />
      <OverviewDialog doc={documents.find((d) => d.id === overviewDoc?.id) ?? overviewDoc} open={!!overviewId} onClose={closeOverview} />
      {p.confirmDialog}
      {p.toastView}
    </div>
  );
}
