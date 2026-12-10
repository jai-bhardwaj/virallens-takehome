"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { DocumentPanel, uploadBlockedReason, type UploadItem } from "@/components/DocumentPanel";
import { MessageView } from "@/components/MessageView";
import { deadlineIn, Logo, shortWait, Spinner, useConfirm, useSecondsLeft } from "@/components/ui";
import { api, ApiError, uploadFile } from "@/lib/api";
import type { DocumentInfo, Features, Message, Usage, User } from "@/lib/types";

const EXAMPLES = [
  "What is the notice period for termination?",
  "Summarise the pricing table.",
  "Where should invoices be sent?",
];

const SAMPLES = [
  { file: "northwind-msa.pdf", as: "northwind-msa.pdf" },
  { file: "vendor-onboarding-notes.txt", as: "vendor-onboarding-notes.txt" },
];
const SAMPLE_REVISION = { file: "northwind-msa-revision-2.pdf", as: "northwind-msa.pdf" };

const THINKING = ["Searching your documents", "Writing an answer from the best passages", "Checking every quote against the source"];

function Thinking() {
  const [step, setStep] = useState(0);
  useEffect(() => {
    const timers = [setTimeout(() => setStep(1), 1200), setTimeout(() => setStep(2), 4500)];
    return () => timers.forEach(clearTimeout);
  }, []);
  return (
    <div className="flex gap-3" role="status" aria-live="polite">
      <div className="mt-1 hidden sm:block">
        <Logo size={26} />
      </div>
      <div className="rounded-2xl rounded-tl-md border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <div className="flex items-center gap-1" aria-hidden>
          {[0, 1, 2].map((i) => (
            <span key={i} className="typing-dot h-1.5 w-1.5 rounded-full bg-indigo-500" style={{ animationDelay: `${i * 0.15}s` }} />
          ))}
        </div>
        <p className="mt-1.5 text-xs text-slate-500">{THINKING[step]}…</p>
      </div>
    </div>
  );
}

function UserMenu({ email, onSignOut, onDelete }: { email: string; onSignOut: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center gap-2 rounded-full py-1 pl-1 pr-2 text-sm text-slate-600 hover:bg-slate-100"
      >
        <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-slate-800 text-xs font-semibold uppercase text-white">
          {email[0]}
        </span>
        <span className="hidden max-w-48 truncate sm:inline">{email}</span>
        <svg viewBox="0 0 20 20" className="h-4 w-4 text-slate-400" fill="currentColor" aria-hidden>
          <path d="M5.2 7.2a1 1 0 0 1 1.4 0L10 10.6l3.4-3.4a1 1 0 1 1 1.4 1.4l-4.1 4.1a1 1 0 0 1-1.4 0L5.2 8.6a1 1 0 0 1 0-1.4Z" />
        </svg>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-2 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 text-sm shadow-lg">
          <p className="truncate px-3 py-2 text-xs text-slate-500">Signed in as {email}</p>
          <button type="button" role="menuitem" onClick={onSignOut} className="block w-full px-3 py-2 text-left hover:bg-slate-50">
            Sign out
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onDelete();
            }}
            className="block w-full px-3 py-2 text-left text-red-600 hover:bg-red-50"
          >
            Delete account and all data
          </button>
        </div>
      )}
    </div>
  );
}

export default function Home() {
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [user, setUser] = useState<User | null>(null);
  const [features, setFeatures] = useState<Features | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  // Set from Retry-After when the server rate-limits questions or the daily cap is reached.
  const [askWaitUntil, setAskWaitUntil] = useState<number | null>(null);
  const askWaitLeft = useSecondsLeft(askWaitUntil);
  const [documents, setDocuments] = useState<DocumentInfo[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<"docs" | "chat">("chat");
  const fileInput = useRef<HTMLInputElement>(null);
  const versionInput = useRef<HTMLInputElement>(null);
  const versionTarget = useRef<DocumentInfo | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const loadDocuments = useCallback(async () => {
    const res = await api<{ documents: DocumentInfo[] }>("/documents");
    setDocuments(res.documents);
    setSelected((prev) => new Set([...prev].filter((id) => res.documents.some((d) => d.id === id))));
  }, []);

  const loadMessages = useCallback(async () => {
    setMessages((await api<{ messages: Message[] }>("/chat/messages")).messages);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const me = await api<{ user: User | null; features: Features; usage: Usage | null }>("/auth/me");
        if (!me.user) {
          router.replace("/login");
          return;
        }
        setUser(me.user);
        setFeatures(me.features);
        setUsage(me.usage);
        await Promise.all([loadDocuments(), loadMessages()]);
      } catch (err) {
        setError((err as Error).message);
      }
    })();
  }, [router, loadDocuments, loadMessages]);

  const summaryPolls = useRef(0);
  useEffect(() => {
    if (!features?.answers || !documents.some((d) => !d.summary) || summaryPolls.current >= 24) return;
    const t = setTimeout(() => {
      summaryPolls.current += 1;
      void loadDocuments().catch(() => {});
    }, 5000);
    return () => clearTimeout(t);
  }, [documents, features, loadDocuments]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, asking]);

  const patchUpload = (id: string, patch: Partial<UploadItem>) =>
    setUploads((list) => list.map((u) => (u.id === id ? { ...u, ...patch } : u)));

  async function upload(files: File[], target?: DocumentInfo) {
    if (!features) return;
    setUploading(true);
    const items: UploadItem[] = files.map((f) => ({
      id: `${Date.now()}-${f.name}-${Math.random()}`,
      name: f.name,
      stage: "queued",
      progress: 0,
      message: "Waiting",
    }));
    // Keep every file of this batch so each one shows its result; the panel decides how many rows to show.
    setUploads((list) => [...items, ...list.filter((u) => u.stage !== "done")]);
    // One file per request, one request at a time: each stays under the host's body limit and timeout.
    let stopped: string | null = null;
    for (const [i, file] of files.entries()) {
      const id = items[i].id;
      if (stopped) {
        patchUpload(id, { stage: "error", message: stopped });
        continue;
      }
      const ext = `.${file.name.toLowerCase().split(".").pop() ?? ""}`;
      if (!features.fileTypes.includes(ext)) {
        patchUpload(id, { stage: "error", message: "Not a supported file type. Upload PDF, Word (.docx), TXT, Markdown or CSV." });
        continue;
      }
      if (file.size > features.maxUploadMb * 1024 * 1024) {
        patchUpload(id, { stage: "error", message: `Larger than ${features.maxUploadMb} MB. Split it or upload a smaller file.` });
        continue;
      }
      patchUpload(id, { stage: "sending", message: "Uploading" });
      for (let attempt = 0; ; attempt++) {
        try {
          const res = await uploadFile<{ replaced: boolean; duplicate: boolean; version: number; document: DocumentInfo; usage: Usage }>(
            target ? `/documents/${target.id}/versions` : "/documents",
            file,
            (fraction) =>
              patchUpload(id, fraction < 1 ? { progress: fraction } : { stage: "reading", progress: 1, message: "Reading and indexing" }),
          );
          setUsage(res.usage);
          patchUpload(id, {
            stage: "done",
            message: res.duplicate
              ? `Already uploaded as ${res.document.name}. Nothing new to add.`
              : res.replaced
                ? `Now version ${res.version}. Answers use only this version.`
                : `Ready · ${res.document.pages} page${res.document.pages === 1 ? "" : "s"}`,
          });
        } catch (err) {
          const status = err instanceof ApiError ? err.status : 0;
          // 429: the server paces big batches. 503: on the hosted demo another save landed first and nothing was kept.
          if ((status === 429 || status === 503) && attempt < 5) {
            const wait = status === 429 ? ((err as ApiError).retryAfter ?? 10) : 2;
            const why = status === 429 ? "Too many uploads at once." : "Server is busy.";
            patchUpload(id, { stage: "sending", progress: 0, message: `${why} Trying again in ${wait}s` });
            await new Promise((r) => setTimeout(r, wait * 1000));
            continue;
          }
          // A retry that finds the file already there means an earlier attempt did land.
          if (status === 409 && attempt > 0) patchUpload(id, { stage: "done", message: "Ready" });
          else if (err instanceof ApiError && (err.code === "document_limit" || err.code === "storage_quota")) {
            // The rest of the batch would hit the same cap, so stop here and say why on each file.
            patchUpload(id, { stage: "error", message: err.message });
            stopped = err.code === "document_limit" ? "Not uploaded: the document limit is reached." : "Not uploaded: storage is full.";
            void api<{ usage: Usage }>("/usage").then((r) => setUsage(r.usage)).catch(() => {});
          } else {
            if (status === 401) router.replace("/login");
            patchUpload(id, { stage: "error", message: (err as Error).message });
          }
        }
        break;
      }
      await loadDocuments().catch(() => {});
    }
    summaryPolls.current = 0;
    setUploading(false);
  }

  async function loadSamples(samples: { file: string; as: string }[]) {
    try {
      const files = await Promise.all(
        samples.map(async (s) => {
          const res = await fetch(`/samples/${s.file}`);
          return new File([await res.blob()], s.as, { type: res.headers.get("content-type") ?? "" });
        }),
      );
      await upload(files);
      setMobileView("chat");
    } catch {
      setError("Couldn't load the sample documents.");
    }
  }

  async function removeDocument(doc: DocumentInfo) {
    const ok = await confirm({
      title: `Delete ${doc.name}?`,
      body: "Its text, every version, its search index and any answers that quoted it are deleted for good.",
      confirmLabel: "Delete document",
      danger: true,
    });
    if (!ok) return;
    try {
      setUsage((await api<{ usage: Usage }>(`/documents/${doc.id}`, { method: "DELETE" })).usage);
    } catch (err) {
      setError((err as Error).message);
    }
    await Promise.all([loadDocuments(), loadMessages()]);
  }

  async function ask(text: string) {
    const q = text.trim();
    if (!q || asking || askWaitLeft > 0) return;
    setAsking(true);
    setError(null);
    setQuestion("");
    setMobileView("chat");
    const temp: Message = { id: "pending", role: "user", content: q, status: null, createdAt: new Date().toISOString(), sources: [] };
    setMessages((m) => [...m, temp]);
    try {
      const res = await api<{ messages: Message[]; usage: Usage }>("/chat", {
        method: "POST",
        body: JSON.stringify({ question: q, documentIds: selected.size ? [...selected] : undefined }),
      });
      setMessages((m) => [...m.filter((x) => x.id !== "pending"), ...res.messages]);
      setUsage(res.usage);
    } catch (err) {
      setMessages((m) => m.filter((x) => x.id !== "pending"));
      setQuestion(q);
      if (err instanceof ApiError && err.status === 401) router.replace("/login");
      if (err instanceof ApiError && err.status === 429 && err.retryAfter) setAskWaitUntil(deadlineIn(err.retryAfter));
      // Out of AI credits: refresh the meter so the composer shows when they reset.
      if (err instanceof ApiError && err.code === "out_of_credits") {
        void api<{ usage: Usage }>("/usage").then((r) => setUsage(r.usage)).catch(() => {});
      }
      setError((err as Error).message);
    }
    setAsking(false);
    composer.current?.focus();
  }

  async function signOut() {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
  }

  async function deleteAccount() {
    const ok = await confirm({
      title: "Delete your account?",
      body: "Your account, every document and the whole chat history are deleted permanently. This can't be undone.",
      confirmLabel: "Delete everything",
      danger: true,
    });
    if (!ok) return;
    await api("/auth/account", { method: "DELETE" });
    router.replace("/signup");
  }

  async function clearChat() {
    const ok = await confirm({ title: "Clear the chat?", body: "All questions and answers are removed. Your documents stay.", confirmLabel: "Clear chat" });
    if (!ok) return;
    await api("/chat/messages", { method: "DELETE" });
    setMessages([]);
  }

  if (!user || !features) {
    return (
      <main className="flex h-full items-center justify-center gap-2 text-sm text-slate-500">
        {error ?? (
          <>
            <Spinner /> Loading
          </>
        )}
      </main>
    );
  }

  const sampleContract = documents.find((d) => d.name === SAMPLE_REVISION.as && d.currentVersion === 1);
  const scopeNames = documents.filter((d) => selected.has(d.id)).map((d) => d.name);
  const accept = features.fileTypes.join(",");
  const maxQuestionChars = usage?.maxQuestionChars ?? 2000;
  const dailyCapReached = !!usage && usage.questionsToday.used >= usage.questionsToday.limit;
  const credits = usage?.credits;
  const creditsLeft = credits && !credits.unlimited ? credits.left : null;
  // A question holds `perQuestion` credits while it is answered, so asking needs at least that many.
  const creditsOut = !!credits && creditsLeft !== null && creditsLeft < credits.perQuestion;
  const creditsResetAt = credits
    ? new Date(credits.resetsAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
    : "";
  const askBlocked = askWaitLeft > 0 || dailyCapReached || creditsOut;
  const resetsAt = usage ? new Date(usage.questionsToday.resetsAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";

  return (
    <div className="flex h-full flex-col">
      {dialog}
      <input
        ref={fileInput}
        type="file"
        multiple
        accept={accept}
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void upload(Array.from(e.target.files));
          e.target.value = "";
        }}
      />
      <input
        ref={versionInput}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length && versionTarget.current) void upload(Array.from(e.target.files), versionTarget.current);
          e.target.value = "";
        }}
      />

      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4">
        <div className="flex items-center gap-2.5">
          <Logo />
          <span className="font-semibold tracking-tight">Ask Your Docs</span>
        </div>
        <UserMenu email={user.email} onSignOut={() => void signOut()} onDelete={() => void deleteAccount()} />
      </header>

      <nav className="flex shrink-0 border-b border-slate-200 bg-white text-sm md:hidden" aria-label="View">
        {(["chat", "docs"] as const).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setMobileView(v)}
            aria-pressed={mobileView === v}
            className={`flex-1 py-2.5 font-medium ${
              mobileView === v ? "border-b-2 border-indigo-600 text-indigo-700" : "text-slate-500"
            }`}
          >
            {v === "chat" ? "Chat" : `Documents (${documents.length})`}
          </button>
        ))}
      </nav>

      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[340px_1fr]">
        <div className={`min-h-0 ${mobileView === "docs" ? "" : "max-md:hidden"}`}>
          <DocumentPanel
            documents={documents}
            features={features}
            usage={usage}
            selected={selected}
            uploads={uploads}
            busy={uploading}
            onToggle={(id) =>
              setSelected((prev) => {
                const next = new Set(prev);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })
            }
            onClearSelection={() => setSelected(new Set())}
            onPickFiles={() => fileInput.current?.click()}
            onDropFiles={(files) => void upload(Array.from(files))}
            onPickVersion={(doc) => {
              versionTarget.current = doc;
              versionInput.current?.click();
            }}
            onDelete={(doc) => void removeDocument(doc)}
            onDismissUpload={(id) => setUploads((list) => list.filter((u) => u.id !== id))}
          />
        </div>

        <main className={`flex min-h-0 flex-col ${mobileView === "chat" ? "" : "max-md:hidden"}`}>
          {!features.answers && (
            <div className="flex shrink-0 items-start gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
              <span className="rounded bg-amber-200/70 px-1.5 py-0.5 font-semibold">Demo mode</span>
              <p className="pt-0.5">
                No AI key is set on this server, so you&apos;ll see the best-matching passages instead of written answers.
              </p>
            </div>
          )}

          <div className="flex-1 overflow-y-auto">
            <div className="mx-auto max-w-3xl space-y-6 px-4 py-6">
              {messages.length === 0 && documents.length === 0 && (
                <div className="mx-auto mt-6 max-w-xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
                  <h2 className="text-xl font-semibold tracking-tight">Ask questions about your own documents</h2>
                  <p className="mt-1 text-sm text-slate-600">
                    Every answer quotes the exact passage it came from. If your documents don&apos;t say, you&apos;re told
                    so instead of getting a guess.
                  </p>
                  <ol className="mt-6 space-y-3 text-sm">
                    {[
                      ["Upload", "a PDF, Word file, text, Markdown or CSV."],
                      ["Ask", "a question in plain words."],
                      ["Check", "the highlighted passage behind each answer."],
                    ].map(([title, body], i) => (
                      <li key={title} className="flex items-center gap-3">
                        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-xs font-semibold text-indigo-700">
                          {i + 1}
                        </span>
                        <span>
                          <span className="font-medium">{title}</span> {body}
                        </span>
                      </li>
                    ))}
                  </ol>
                  <div className="mt-7 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => fileInput.current?.click()}
                      disabled={uploading || !!uploadBlockedReason(usage)}
                      className="btn-primary"
                    >
                      Upload a document
                    </button>
                    <button type="button" onClick={() => void loadSamples(SAMPLES)} disabled={uploading} className="btn-secondary">
                      {uploading && <Spinner />}
                      Try with sample documents
                    </button>
                  </div>
                  <p className="mt-3 text-xs text-slate-500">
                    The samples are a made-up 3-page contract with a pricing table and a vendor note that hides an instruction
                    to AI.
                  </p>
                </div>
              )}

              {messages.length === 0 && documents.length > 0 && (
                <div className="mx-auto mt-10 max-w-xl text-center">
                  <h2 className="text-lg font-semibold tracking-tight">What would you like to know?</h2>
                  <p className="mt-1 text-sm text-slate-600">
                    Answers use only your documents and cite the exact passage.
                  </p>
                  <div className="mt-5 flex flex-wrap justify-center gap-2">
                    {EXAMPLES.map((e) => (
                      <button
                        key={e}
                        type="button"
                        onClick={() => void ask(e)}
                        className="rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-sm text-slate-700 shadow-sm transition hover:border-indigo-300 hover:text-indigo-700"
                      >
                        {e}
                      </button>
                    ))}
                  </div>
                  {sampleContract && (
                    <p className="mt-6 text-xs text-slate-500">
                      Want to see versions?{" "}
                      <button
                        type="button"
                        disabled={uploading}
                        onClick={() => void loadSamples([SAMPLE_REVISION])}
                        className="font-medium text-indigo-600 hover:underline disabled:opacity-50"
                      >
                        Upload revision 2 of the contract
                      </button>{" "}
                      and answers switch to it.
                    </p>
                  )}
                </div>
              )}

              {messages.map((m) => (
                <MessageView key={m.id} message={m} />
              ))}
              {asking && <Thinking />}
              <div ref={bottom} />
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void ask(question);
            }}
            className="shrink-0 border-t border-slate-200 bg-white px-4 py-3"
          >
            <div className="mx-auto max-w-3xl">
              <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span>Asking</span>
                {scopeNames.length ? (
                  <>
                    {scopeNames.map((n) => (
                      <span key={n} className="max-w-48 truncate rounded-full bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700">
                        {n}
                      </span>
                    ))}
                    <button type="button" onClick={() => setSelected(new Set())} className="text-indigo-600 hover:underline">
                      Ask all instead
                    </button>
                  </>
                ) : (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-600">
                    all documents ({documents.length})
                  </span>
                )}
                {messages.length > 0 && (
                  <button type="button" onClick={() => void clearChat()} className="ml-auto text-slate-500 hover:text-slate-800">
                    Clear chat
                  </button>
                )}
              </div>
              {error && (
                <p role="alert" className="mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                  {error}
                  {askWaitLeft > 0 && askWaitLeft < 90 && <span className="font-medium"> ({shortWait(askWaitLeft)} left)</span>}
                </p>
              )}
              {creditsOut && !dailyCapReached && !error && (
                <p role="status" className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  You&apos;ve used your AI credits for this {credits.period}. They reset on {creditsResetAt}. Your documents and past
                  answers are still here.
                </p>
              )}
              {dailyCapReached && !error && (
                <p role="status" className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  You&apos;ve used all {usage.questionsToday.limit} questions for today. You can ask again at {resetsAt}.
                </p>
              )}
              <div className="flex items-end gap-2 rounded-xl border border-slate-300 bg-white p-1.5 shadow-sm transition focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-200">
                <textarea
                  ref={composer}
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void ask(question);
                    }
                  }}
                  rows={1}
                  maxLength={maxQuestionChars}
                  aria-label="Your question"
                  placeholder={documents.length ? "Ask a question about your documents" : "Upload a document first, then ask"}
                  className="max-h-40 min-h-10 flex-1 resize-none bg-transparent px-2.5 py-2 text-sm outline-none [field-sizing:content]"
                />
                <button
                  type="submit"
                  disabled={asking || askBlocked || !question.trim()}
                  className="btn-primary h-10 px-3.5"
                  aria-label="Ask"
                  title={askWaitLeft > 0 ? `You can ask again in ${shortWait(askWaitLeft)}` : undefined}
                >
                  {asking ? (
                    <Spinner />
                  ) : (
                    <svg viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor" aria-hidden>
                      <path d="M3.1 2.6a1 1 0 0 1 1.1-.1l13 6.6a1 1 0 0 1 0 1.8l-13 6.6a1 1 0 0 1-1.4-1.2L4.6 11H10a1 1 0 1 0 0-2H4.6L2.8 3.7a1 1 0 0 1 .3-1.1Z" />
                    </svg>
                  )}
                </button>
              </div>
              <p className="mt-1.5 hidden text-[11px] text-slate-400 sm:block">
                Enter to ask · Shift+Enter for a new line
                {usage && ` · ${usage.questionsToday.used} of ${usage.questionsToday.limit} questions today`}
                {credits && creditsLeft !== null && (
                  <span title={`AI credits reset on ${creditsResetAt}`}>
                    {" · "}
                    <span
                      className="inline-block h-1 w-10 overflow-hidden rounded-full bg-slate-200 align-middle"
                      role="meter"
                      aria-label="AI credits left"
                      aria-valuemin={0}
                      aria-valuemax={credits.allowance}
                      aria-valuenow={creditsLeft}
                    >
                      <span
                        className={`block h-full rounded-full ${creditsOut ? "bg-amber-500" : "bg-indigo-400"}`}
                        style={{ width: `${Math.min(100, Math.round((creditsLeft / Math.max(1, credits.allowance)) * 100))}%` }}
                      />
                    </span>{" "}
                    {creditsLeft} of {credits.allowance} credits
                  </span>
                )}
                {question.length > maxQuestionChars * 0.9 && ` · ${question.length} of ${maxQuestionChars} characters`}
              </p>
            </div>
          </form>
        </main>
      </div>
    </div>
  );
}
