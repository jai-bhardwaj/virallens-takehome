"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { DocumentPanel } from "@/components/DocumentPanel";
import { MessageView } from "@/components/MessageView";
import { api, ApiError } from "@/lib/api";
import type { DocumentInfo, Features, Message, User } from "@/lib/types";

const EXAMPLES = ["What is the notice period for termination?", "Summarise the pricing table.", "What changed in the latest version?"];

export default function Home() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [features, setFeatures] = useState<Features | null>(null);
  const [documents, setDocuments] = useState<DocumentInfo[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
        const me = await api<{ user: User | null; features: Features }>("/auth/me");
        if (!me.user) {
          router.replace("/login");
          return;
        }
        setUser(me.user);
        setFeatures(me.features);
        await Promise.all([loadDocuments(), loadMessages()]);
      } catch (err) {
        setError((err as Error).message);
      }
    })();
  }, [router, loadDocuments, loadMessages]);

  // Overviews are written in the background after upload; check back a few times.
  const summaryPolls = useRef(0);
  useEffect(() => {
    if (!features?.answers || !documents.some((d) => !d.summary) || summaryPolls.current >= 6) return;
    const t = setTimeout(() => {
      summaryPolls.current += 1;
      void loadDocuments().catch(() => {});
    }, 5000);
    return () => clearTimeout(t);
  }, [documents, features, loadDocuments]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, asking]);

  async function ask(text: string) {
    const q = text.trim();
    if (!q || asking) return;
    setAsking(true);
    setError(null);
    setQuestion("");
    const temp: Message = { id: "pending", role: "user", content: q, status: null, createdAt: new Date().toISOString(), sources: [] };
    setMessages((m) => [...m, temp]);
    try {
      const res = await api<{ messages: Message[] }>("/chat", {
        method: "POST",
        body: JSON.stringify({ question: q, documentIds: selected.size ? [...selected] : undefined }),
      });
      setMessages((m) => [...m.filter((x) => x.id !== "pending"), ...res.messages]);
    } catch (err) {
      setMessages((m) => m.filter((x) => x.id !== "pending"));
      setQuestion(q);
      if (err instanceof ApiError && err.status === 401) router.replace("/login");
      setError((err as Error).message);
    }
    setAsking(false);
  }

  async function signOut() {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
  }

  async function deleteAccount() {
    if (!window.confirm("Delete your account, every document and the whole chat history permanently? This can't be undone.")) return;
    await api("/auth/account", { method: "DELETE" });
    router.replace("/signup");
  }

  async function clearChat() {
    if (!window.confirm("Clear the whole chat history?")) return;
    await api("/chat/messages", { method: "DELETE" });
    setMessages([]);
  }

  if (!user || !features) {
    return <main className="flex h-full items-center justify-center text-sm text-slate-500">{error ?? "Loading…"}</main>;
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-2">
        <h1 className="font-semibold tracking-tight">Ask Your Docs</h1>
        <div className="flex items-center gap-3 text-sm">
          <span className="hidden text-slate-500 sm:inline">{user.email}</span>
          <button type="button" onClick={() => void clearChat()} className="text-slate-600 hover:underline">
            Clear chat
          </button>
          <button type="button" onClick={() => void signOut()} className="text-slate-600 hover:underline">
            Sign out
          </button>
          <button type="button" onClick={() => void deleteAccount()} className="text-red-600 hover:underline">
            Delete account
          </button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[320px_1fr]">
        <div className="min-h-0 max-md:max-h-[45vh]">
          <DocumentPanel
            documents={documents}
            features={features}
            selected={selected}
            onToggle={(id) =>
              setSelected((prev) => {
                const next = new Set(prev);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })
            }
            onChanged={() => {
              summaryPolls.current = 0;
              void loadDocuments();
            }}
            onDeleted={() => void Promise.all([loadDocuments(), loadMessages()])}
          />
        </div>

        <main className="flex min-h-0 flex-col">
          {!features.answers && (
            <p className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
              Written answers are off on this server (no Anthropic API key set). You&apos;ll see the best-matching passages instead.
            </p>
          )}
          <div className="flex-1 space-y-6 overflow-y-auto px-4 py-6">
            {messages.length === 0 && (
              <div className="mx-auto max-w-lg text-center text-sm text-slate-600">
                <p className="font-medium text-slate-800">Ask anything about your documents.</p>
                <p className="mt-1">
                  Answers only use what your documents say. Each one cites the exact passage, and if the documents don&apos;t
                  say, you&apos;ll be told instead of getting a guess.
                </p>
                {documents.length > 0 && (
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    {EXAMPLES.map((e) => (
                      <button
                        key={e}
                        type="button"
                        onClick={() => void ask(e)}
                        className="rounded-full border border-slate-300 bg-white px-3 py-1 text-xs hover:border-indigo-400"
                      >
                        {e}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {messages.map((m) => (
              <MessageView key={m.id} message={m} />
            ))}
            {asking && <p className="text-sm text-slate-500">Reading your documents…</p>}
            <div ref={bottom} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void ask(question);
            }}
            className="border-t border-slate-200 bg-white p-3"
          >
            {error && <p className="mb-2 text-sm text-red-700">{error}</p>}
            <div className="flex gap-2">
              <textarea
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void ask(question);
                  }
                }}
                rows={2}
                maxLength={2000}
                placeholder={
                  selected.size ? `Ask about the ${selected.size} selected document(s)…` : "Ask a question about your documents…"
                }
                className="flex-1 resize-none rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200"
              />
              <button
                type="submit"
                disabled={asking || !question.trim()}
                className="self-end rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                Ask
              </button>
            </div>
          </form>
        </main>
      </div>
    </div>
  );
}
