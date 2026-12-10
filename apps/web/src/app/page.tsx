"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { DocumentPanel, type FolderSuggestionView, uploadBlockedReason, type UploadItem } from "@/components/DocumentPanel";
import { AnswerProgress, AppSkeleton, ChatSkeleton } from "@/components/Loading";
import { MessageView } from "@/components/MessageView";
import { useToasts } from "@/components/Toasts";
import { deadlineIn, FolderDot, MenuButton, MenuItem, shortWait, Spinner, useConfirm, useSecondsLeft, Wordmark } from "@/components/ui";
import { api, ApiError, uploadFile } from "@/lib/api";
import { afterExit, MOTION, usePresence } from "@/lib/motion";
import type { DocumentInfo, Features, Folder, FolderColor, FolderList, Message, Scope, Usage, User } from "@/lib/types";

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

const FOLDER_COLORS: FolderColor[] = ["blue", "sage", "tan", "clay", "teal", "ochre", "rose", "stone"];
const DEFAULT_FOLDER_LIMIT = 20;

/** The colour used least so far (the server uses the same rule when none is sent). */
function nextColor(folders: Folder[]): FolderColor {
  let best = FOLDER_COLORS[0];
  let fewest = Infinity;
  for (const c of FOLDER_COLORS) {
    const n = folders.filter((f) => f.color === c).length;
    if (n < fewest) {
      best = c;
      fewest = n;
    }
  }
  return best;
}

const byName = (a: Folder, b: Folder) => a.name.toLowerCase().localeCompare(b.name.toLowerCase());
const plainFolder = ({ id, name, color, createdAt }: Folder): Folder => ({ id, name, color, createdAt });
const files = (n: number) => `${n} file${n === 1 ? "" : "s"}`;

const MOBILE = "(max-width: 767px)";
function useIsMobile() {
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

export default function Home() {
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const { toast, toasts } = useToasts();
  const isMobile = useIsMobile();
  const [user, setUser] = useState<User | null>(null);
  const [features, setFeatures] = useState<Features | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [bootAttempt, setBootAttempt] = useState(0);
  // Set from Retry-After when the server rate-limits questions or the daily cap is reached.
  const [askWaitUntil, setAskWaitUntil] = useState<number | null>(null);
  const askWaitLeft = useSecondsLeft(askWaitUntil);
  const [documents, setDocuments] = useState<DocumentInfo[]>([]);
  const [docsLoaded, setDocsLoaded] = useState(false);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [folderLimit, setFolderLimit] = useState(DEFAULT_FOLDER_LIMIT);
  const [foldersLoaded, setFoldersLoaded] = useState(false);
  const [scope, setScope] = useState<Scope>({ kind: "all" });
  const [messages, setMessages] = useState<Message[]>([]);
  const [messagesLoaded, setMessagesLoaded] = useState(false);
  const [freshId, setFreshId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const [suggestions, setSuggestions] = useState<Map<string, FolderSuggestionView>>(new Map());
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawer = usePresence(drawerOpen && isMobile, MOTION.base);
  const fileInput = useRef<HTMLInputElement>(null);
  const versionInput = useRef<HTMLInputElement>(null);
  const versionTarget = useRef<DocumentInfo | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const tempIds = useRef(0);
  // Latest lists for actions that finish later (an Undo in a toast, a move after a create).
  const docsRef = useRef(documents);
  const foldersRef = useRef(folders);
  useEffect(() => {
    docsRef.current = documents;
    foldersRef.current = folders;
  }, [documents, folders]);

  const loadDocuments = useCallback(async () => {
    const res = await api<{ documents: DocumentInfo[] }>("/documents");
    setDocuments(res.documents);
    setDocsLoaded(true);
    setSelected((prev) => new Set([...prev].filter((id) => res.documents.some((d) => d.id === id))));
  }, []);

  const loadMessages = useCallback(async () => {
    setMessages((await api<{ messages: Message[] }>("/chat/messages")).messages);
    setMessagesLoaded(true);
  }, []);

  const loadFolders = useCallback(async () => {
    const res = await api<FolderList>("/folders");
    setFolders(res.folders.map(plainFolder));
    setFolderLimit(res.limit);
    setFoldersLoaded(true);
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
        await Promise.all([loadDocuments(), loadMessages(), loadFolders()]);
      } catch (err) {
        setBootError((err as Error).message);
      }
    })();
  }, [router, loadDocuments, loadMessages, loadFolders, bootAttempt]);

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
    bottom.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [messages, asking]);

  // Escape closes the phone drawer.
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);
  const scopeDocs = useMemo(
    () =>
      scope.kind === "folder"
        ? documents.filter((d) => d.folderId === scope.id)
        : scope.kind === "unfiled"
          ? documents.filter((d) => !d.folderId)
          : documents,
    [documents, scope],
  );
  const scopeFolder = scope.kind === "folder" ? folderById.get(scope.id) : undefined;
  const scopeName = scope.kind === "folder" ? (scopeFolder?.name ?? "Folder") : scope.kind === "unfiled" ? "Unfiled" : "All documents";

  function chooseScope(next: Scope) {
    setScope(next);
    setSelected(new Set());
    setDrawerOpen(false);
  }

  // ---- Folders: every change shows at once and is rolled back if the server says no. ----

  async function moveDocument(documentId: string, folderId: string | null, opts: { quiet?: boolean } = {}) {
    const doc = docsRef.current.find((d) => d.id === documentId);
    if (!doc || doc.folderId === folderId) return;
    const before = doc.folderId;
    setDocuments((list) => list.map((d) => (d.id === documentId ? { ...d, folderId } : d)));
    setSuggestions((m) => {
      const next = new Map(m);
      next.delete(documentId);
      return next;
    });
    try {
      await api(`/documents/${documentId}/folder`, { method: "PUT", body: JSON.stringify({ folderId }) });
      if (!opts.quiet) {
        const where = folderId ? (foldersRef.current.find((f) => f.id === folderId)?.name ?? "the folder") : "Unfiled";
        toast(`Moved ${doc.name} to ${where}.`, {
          action: { label: "Undo", onClick: () => void moveDocument(documentId, before, { quiet: true }) },
        });
      }
    } catch (err) {
      setDocuments((list) => list.map((d) => (d.id === documentId ? { ...d, folderId: before } : d)));
      toast(`Couldn't move ${doc.name}. ${(err as Error).message}`, { tone: "error" });
    }
  }

  async function createFolder(name: string, moveDocumentId?: string) {
    const temp: Folder = { id: `temp-${++tempIds.current}`, name, color: nextColor(folders), createdAt: new Date().toISOString(), pending: true };
    setFolders((list) => [...list, temp].sort(byName));
    try {
      const res = await api<{ folder: Folder } & FolderList>("/folders", {
        method: "POST",
        body: JSON.stringify({ name, color: temp.color }),
      });
      setFolders((list) => list.map((f) => (f.id === temp.id ? plainFolder(res.folder) : f)).sort(byName));
      setFolderLimit(res.limit);
      if (moveDocumentId) {
        const doc = docsRef.current.find((d) => d.id === moveDocumentId);
        await moveDocument(moveDocumentId, res.folder.id, { quiet: true });
        toast(doc ? `Made ${res.folder.name} and moved ${doc.name} into it.` : `Made ${res.folder.name}.`, { tone: "success" });
      }
    } catch (err) {
      setFolders((list) => list.filter((f) => f.id !== temp.id));
      toast(`Couldn't make "${name}". ${(err as Error).message}`, { tone: "error" });
      if (err instanceof ApiError && err.code === "folder_limit") void loadFolders().catch(() => {});
    }
  }

  async function renameFolder(folder: Folder, name: string) {
    setFolders((list) => list.map((f) => (f.id === folder.id ? { ...f, name } : f)).sort(byName));
    try {
      await api(`/folders/${folder.id}`, { method: "PATCH", body: JSON.stringify({ name }) });
    } catch (err) {
      setFolders((list) => list.map((f) => (f.id === folder.id ? { ...f, name: folder.name } : f)).sort(byName));
      toast(`Couldn't rename ${folder.name}. ${(err as Error).message}`, { tone: "error" });
    }
  }

  async function deleteFolder(folder: Folder) {
    const inside = documents.filter((d) => d.folderId === folder.id).length;
    const ok = await confirm({
      title: `Delete the folder ${folder.name}?`,
      body:
        inside > 0
          ? `Only the folder goes. Its ${files(inside)} move to Unfiled and stay searchable; no document is deleted.`
          : "The folder is empty. No document is affected.",
      confirmLabel: "Delete folder",
      danger: true,
    });
    if (!ok) return;
    const beforeFolders = folders;
    const beforeDocs = documents;
    setFolders((list) => list.filter((f) => f.id !== folder.id));
    setDocuments((list) => list.map((d) => (d.folderId === folder.id ? { ...d, folderId: null } : d)));
    if (scope.kind === "folder" && scope.id === folder.id) setScope({ kind: "all" });
    try {
      await api(`/folders/${folder.id}`, { method: "DELETE" });
      toast(inside > 0 ? `Deleted ${folder.name}. ${files(inside)} moved to Unfiled.` : `Deleted ${folder.name}.`);
    } catch (err) {
      setFolders(beforeFolders);
      setDocuments(beforeDocs);
      toast(`Couldn't delete ${folder.name}. ${(err as Error).message}`, { tone: "error" });
    }
  }

  function acceptSuggestion(doc: DocumentInfo, s: FolderSuggestionView) {
    const existing = folders.find((f) => !f.pending && (f.id === s.folderId || f.name.toLowerCase() === s.name.toLowerCase()));
    if (existing) void moveDocument(doc.id, existing.id);
    else void createFolder(s.name, doc.id);
  }

  async function suggestFor(documentId: string) {
    try {
      const res = await api<{ suggestion: FolderSuggestionView | null }>(`/documents/${documentId}/folder-suggestion`);
      if (res.suggestion) setSuggestions((m) => new Map(m).set(documentId, res.suggestion!));
    } catch {
      // A suggestion is optional; a failed one is simply not shown.
    }
  }

  // ---- Uploads ----

  const patchUpload = (id: string, patch: Partial<UploadItem>) =>
    setUploads((list) => list.map((u) => (u.id === id ? { ...u, ...patch } : u)));

  const removeUpload = useCallback((id: string, opts: { onlyIfDone?: boolean } = {}) => {
    setUploads((list) => list.map((u) => (u.id === id && (!opts.onlyIfDone || u.stage === "done") ? { ...u, leaving: true } : u)));
    void afterExit(MOTION.slow).then(() => setUploads((list) => list.filter((u) => !(u.id === id && u.leaving))));
  }, []);

  async function upload(picked: File[], target?: DocumentInfo) {
    if (!features) return;
    setUploading(true);
    // New files go into the folder being viewed, so "upload into Legal" is one step.
    const intoFolder = !target && scope.kind === "folder" ? scope.id : null;
    const items: UploadItem[] = picked.map((f) => ({
      id: `${f.name}-${Math.random()}`,
      name: f.name,
      stage: "queued",
      progress: 0,
      message: "Waiting",
    }));
    // Keep every file of this batch so each one shows its result; the panel decides how many rows to show.
    setUploads((list) => [...items, ...list.filter((u) => u.stage !== "done")]);
    // One file per request, one request at a time: each stays under the host's body limit and timeout.
    let stopped: string | null = null;
    for (const [i, file] of picked.entries()) {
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
      let indexTimer: ReturnType<typeof setTimeout> | undefined;
      for (let attempt = 0; ; attempt++) {
        try {
          const res = await uploadFile<{ replaced: boolean; duplicate: boolean; version: number; document: DocumentInfo; usage: Usage }>(
            target ? `/documents/${target.id}/versions` : "/documents",
            file,
            (fraction) => {
              if (fraction < 1) {
                patchUpload(id, { progress: fraction });
                return;
              }
              patchUpload(id, { stage: "reading", progress: 1, message: "Reading the text" });
              // The server reads, then chunks and indexes, in the same request; show the second step after a moment.
              clearTimeout(indexTimer);
              indexTimer = setTimeout(
                () =>
                  setUploads((list) =>
                    list.map((u) => (u.id === id && u.stage === "reading" ? { ...u, stage: "indexing", message: "Indexing passages for search" } : u)),
                  ),
                900,
              );
            },
          );
          clearTimeout(indexTimer);
          setUsage(res.usage);
          const isNew = !res.duplicate && !res.replaced;
          if (isNew && intoFolder) await api(`/documents/${res.document.id}/folder`, { method: "PUT", body: JSON.stringify({ folderId: intoFolder }) }).catch(() => {});
          else if (isNew) void suggestFor(res.document.id);
          patchUpload(id, {
            stage: "done",
            message: res.duplicate
              ? `Already uploaded as ${res.document.name}. Nothing new to add.`
              : res.replaced
                ? `Now version ${res.version}. Answers use only this version.`
                : `Ready · ${res.document.pages} page${res.document.pages === 1 ? "" : "s"}${intoFolder ? ` · in ${folderById.get(intoFolder)?.name ?? "the folder"}` : ""}`,
          });
        } catch (err) {
          clearTimeout(indexTimer);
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
    // Finished rows leave on their own after a moment; failures stay until dismissed.
    setTimeout(() => items.forEach((it) => removeUpload(it.id, { onlyIfDone: true })), 5000);
  }

  async function loadSamples(samples: { file: string; as: string }[]) {
    try {
      const picked = await Promise.all(
        samples.map(async (s) => {
          const res = await fetch(`/samples/${s.file}`);
          return new File([await res.blob()], s.as, { type: res.headers.get("content-type") ?? "" });
        }),
      );
      await upload(picked);
    } catch {
      toast("Couldn't load the sample documents.", { tone: "error" });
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
    setLeaving((s) => new Set(s).add(doc.id));
    const unmark = () =>
      setLeaving((s) => {
        const next = new Set(s);
        next.delete(doc.id);
        return next;
      });
    try {
      const [res] = await Promise.all([api<{ usage: Usage }>(`/documents/${doc.id}`, { method: "DELETE" }), afterExit(MOTION.slow)]);
      setUsage(res.usage);
      await Promise.all([loadDocuments(), loadMessages()]);
      unmark();
      toast(`Deleted ${doc.name}.`);
    } catch (err) {
      unmark();
      toast(`Couldn't delete ${doc.name}. ${(err as Error).message}`, { tone: "error" });
    }
  }

  // ---- Asking ----

  async function ask(text: string) {
    const q = text.trim();
    if (!q || asking || askWaitLeft > 0) return;
    if (scopeDocs.length === 0) {
      setError(scope.kind === "all" ? "Upload a document first, then ask." : `${scopeName} has no documents yet. Move some in, or ask all documents.`);
      return;
    }
    setAsking(true);
    setError(null);
    setQuestion("");
    setFreshId(null);
    const temp: Message = { id: "pending", role: "user", content: q, status: null, createdAt: new Date().toISOString(), sources: [] };
    setMessages((m) => [...m, temp]);
    const picked = [...selected];
    const body =
      scope.kind === "folder"
        ? { question: q, folderId: scope.id, documentIds: picked.length ? picked : undefined }
        : scope.kind === "unfiled"
          ? { question: q, documentIds: picked.length ? picked : scopeDocs.map((d) => d.id) }
          : { question: q, documentIds: picked.length ? picked : undefined };
    try {
      const res = await api<{ messages: Message[]; usage: Usage }>("/chat", { method: "POST", body: JSON.stringify(body) });
      setMessages((m) => [...m.filter((x) => x.id !== "pending"), ...res.messages]);
      setFreshId(res.messages.find((x) => x.role === "assistant")?.id ?? null);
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
      if (err instanceof ApiError && (err.code === "folder_empty" || err.code === "folder_not_found")) void loadFolders().catch(() => {});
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
      body: "Your account, every document and folder, and the whole chat history are deleted permanently. This can't be undone.",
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
      <AppSkeleton
        error={bootError}
        onRetry={() => {
          setBootError(null);
          setBootAttempt((n) => n + 1);
        }}
      />
    );
  }

  const sampleContract = documents.find((d) => d.name === SAMPLE_REVISION.as && d.currentVersion === 1);
  const pickedNames = scopeDocs.filter((d) => selected.has(d.id)).map((d) => d.name);
  const askingCount = pickedNames.length || scopeDocs.length;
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
  const scopeEmpty = docsLoaded && documents.length > 0 && scopeDocs.length === 0;
  const askBlocked = askWaitLeft > 0 || dailyCapReached || creditsOut || scopeEmpty;
  const resetsAt = usage ? new Date(usage.questionsToday.resetsAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  const unfiledCount = documents.filter((d) => !d.folderId).length;

  const scopeOptions: { scope: Scope; name: string; count: number; color?: FolderColor }[] = [
    { scope: { kind: "all" }, name: "All documents", count: documents.length },
    ...folders
      .filter((f) => !f.pending)
      .map((f) => ({ scope: { kind: "folder", id: f.id } as Scope, name: f.name, count: documents.filter((d) => d.folderId === f.id).length, color: f.color })),
    ...(folders.length ? [{ scope: { kind: "unfiled" } as Scope, name: "Unfiled", count: unfiledCount }] : []),
  ];
  const sameScope = (a: Scope, b: Scope) => a.kind === b.kind && (a.kind !== "folder" || (b.kind === "folder" && a.id === b.id));

  const panel = (
    <DocumentPanel
      documents={documents}
      visible={scopeDocs}
      docsLoaded={docsLoaded}
      features={features}
      usage={usage}
      selected={selected}
      uploads={uploads}
      busy={uploading}
      leaving={leaving}
      folders={folders}
      foldersLoaded={foldersLoaded}
      folderLimit={folderLimit}
      scope={scope}
      suggestions={suggestions}
      onScope={chooseScope}
      onCreateFolder={(name, docId) => void createFolder(name, docId)}
      onRenameFolder={(f, name) => void renameFolder(f, name)}
      onDeleteFolder={(f) => void deleteFolder(f)}
      onMove={(docId, folderId) => void moveDocument(docId, folderId)}
      onAcceptSuggestion={acceptSuggestion}
      onDismissSuggestion={(doc) =>
        setSuggestions((m) => {
          const next = new Map(m);
          next.delete(doc.id);
          return next;
        })
      }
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
      onDropFiles={(list) => void upload(Array.from(list))}
      onPickVersion={(doc) => {
        versionTarget.current = doc;
        versionInput.current?.click();
      }}
      onDelete={(doc) => void removeDocument(doc)}
      onDismissUpload={removeUpload}
    />
  );

  return (
    <div className="flex h-dvh flex-col">
      {dialog}
      {toasts}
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

      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-sand-200 bg-sand-50 pl-[max(0.5rem,var(--safe-left))] pr-[max(1rem,var(--safe-right))] pt-[var(--safe-top)] md:pl-4">
        <div className="flex h-14 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label={`Documents and folders (${documents.length})`}
            aria-expanded={drawerOpen}
            className="press tap inline-flex h-10 w-10 items-center justify-center rounded-lg text-sand-700 hover:bg-sand-150 md:hidden"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
              <path d="M4 6h16M4 12h16M4 18h10" />
            </svg>
          </button>
          <Wordmark size={26} />
        </div>
        <MenuButton
          label="Account"
          menuClassName="w-60"
          triggerClassName="press tap flex items-center gap-2 rounded-full py-1 pl-1 pr-2 text-sm text-sand-600 hover:bg-sand-150"
          trigger={
            <>
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-sand-900 text-xs font-semibold uppercase text-white">
                {user.email[0]}
              </span>
              <span className="hidden max-w-48 truncate sm:inline">{user.email}</span>
            </>
          }
        >
          {(close) => (
            <>
              <p className="truncate px-3 py-2 text-xs text-sand-500">Signed in as {user.email}</p>
              <MenuItem
                onSelect={() => {
                  close();
                  void signOut();
                }}
              >
                Sign out
              </MenuItem>
              <MenuItem
                danger
                onSelect={() => {
                  close();
                  void deleteAccount();
                }}
              >
                Delete account and all data
              </MenuItem>
            </>
          )}
        </MenuButton>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[340px_1fr]">
        {drawer.mounted && (
          <div
            aria-hidden
            data-state={drawer.state}
            onClick={() => setDrawerOpen(false)}
            className="drawer-scrim fixed inset-0 z-30 bg-sand-900/25 md:hidden"
          />
        )}
        <aside
          className="sidebar min-h-0 border-r border-sand-200 bg-sand-50"
          data-open={drawerOpen}
          aria-label="Documents and folders"
          inert={isMobile && !drawerOpen}
        >
          <div className="flex items-center justify-between px-4 pt-2 md:hidden">
            <span className="text-xs font-medium text-sand-600">Documents and folders</span>
            <button type="button" onClick={() => setDrawerOpen(false)} aria-label="Close" className="press tap rounded-lg px-2 text-lg text-sand-600">
              ×
            </button>
          </div>
          <div className="h-full min-h-0 max-md:h-[calc(100%-2.75rem)]">{panel}</div>
        </aside>

        <main className="flex min-h-0 flex-col">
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
              {!messagesLoaded || !docsLoaded ? (
                <ChatSkeleton />
              ) : (
                <>
                  {messages.length === 0 && documents.length === 0 && (
                    <div className="animate-rise mx-auto mt-6 max-w-xl rounded-2xl border border-sand-200 bg-white p-6 shadow-sm sm:p-8">
                      <h2 className="font-serif text-[30px] leading-tight tracking-[-0.01em]">Ask questions about your own documents</h2>
                      <p className="mt-2 text-sm text-sand-600">
                        Every answer quotes the exact passage it came from. If your documents don&apos;t say, you&apos;re told
                        so instead of getting a guess.
                      </p>
                      <ol className="mt-6 space-y-3 text-sm">
                        {[
                          ["Upload", "a PDF, Word file, text, Markdown or CSV."],
                          ["Ask", "a question in plain words."],
                          ["Check", "the highlighted passage behind each answer."],
                        ].map(([title, body], i) => (
                          <li key={title} className="animate-rise flex items-center gap-3" style={{ animationDelay: `${80 + i * 60}ms` }}>
                            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-sand-100 font-mono text-xs font-medium text-sand-700">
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
                          className="btn-primary tap"
                        >
                          Upload a document
                        </button>
                        <button type="button" onClick={() => void loadSamples(SAMPLES)} disabled={uploading} className="btn-secondary tap">
                          {uploading && <Spinner />}
                          Try with sample documents
                        </button>
                      </div>
                      <p className="mt-3 text-xs text-sand-500">
                        The samples are a made-up 3-page contract with a pricing table and a vendor note that hides an instruction
                        to AI.
                      </p>
                    </div>
                  )}

                  {messages.length === 0 && documents.length > 0 && (
                    <div className="animate-rise mx-auto mt-10 max-w-xl text-center">
                      <h2 className="font-serif text-[30px] leading-tight tracking-[-0.01em]">What would you like to know?</h2>
                      <p className="mt-1 text-sm text-sand-600">
                        Asking {scope.kind === "all" ? "all your documents" : scopeName} · answers cite the exact passage.
                      </p>
                      <div className="scrollbar-none -mx-4 mt-5 flex gap-2 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:justify-center md:px-0">
                        {EXAMPLES.map((e, i) => (
                          <button
                            key={e}
                            type="button"
                            disabled={scopeEmpty}
                            onClick={() => void ask(e)}
                            style={{ animationDelay: `${60 + i * 50}ms` }}
                            className="animate-rise press tap shrink-0 rounded-full border border-sand-200 bg-white px-3.5 py-1.5 text-sm text-sand-700 shadow-sm hover:border-sand-300 hover:text-sand-900 disabled:opacity-50"
                          >
                            {e}
                          </button>
                        ))}
                      </div>
                      {sampleContract && (
                        <p className="mt-6 text-xs text-sand-500">
                          Want to see versions?{" "}
                          <button
                            type="button"
                            disabled={uploading}
                            onClick={() => void loadSamples([SAMPLE_REVISION])}
                            className="font-medium text-accent-700 hover:underline disabled:opacity-50"
                          >
                            Upload revision 2 of the contract
                          </button>{" "}
                          and answers switch to it.
                        </p>
                      )}
                    </div>
                  )}

                  {messages.map((m) => (
                    <MessageView key={m.id} message={m} fresh={m.id === freshId} />
                  ))}
                  {asking && <AnswerProgress scopeLabel={`${scopeName}, ${files(askingCount)}`} />}
                </>
              )}
              <div ref={bottom} />
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void ask(question);
            }}
            className="shrink-0 border-t border-sand-200 bg-sand-50 px-3 pb-[calc(0.75rem+var(--safe-bottom))] pt-2.5 md:px-4"
          >
            <div className="mx-auto max-w-3xl">
              <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-sand-600">
                <MenuButton
                  label={`Asking ${scopeName}, ${files(askingCount)}. Change what to ask`}
                  title="Change what to ask"
                  align="left"
                  menuClassName="w-64"
                  triggerClassName="press tap inline-flex h-8 max-w-[80vw] items-center gap-1.5 rounded-full border border-sand-200 bg-white px-3 text-[12.5px] text-sand-900 hover:border-sand-300"
                  trigger={
                    <>
                      <span className="text-sand-500">Asking</span>
                      {scopeFolder ? (
                        <FolderDot color={scopeFolder.color} />
                      ) : (
                        <span aria-hidden className={`inline-block h-2 w-2 shrink-0 rounded-[3px] border-[1.5px] ${scope.kind === "unfiled" ? "border-dashed border-sand-500" : "border-sand-900"}`} />
                      )}
                      <span className="truncate font-medium">{pickedNames.length ? `${pickedNames.length} picked in ${scopeName}` : scopeName}</span>
                      <span className="shrink-0 text-sand-500">· {files(askingCount)}</span>
                      <svg viewBox="0 0 20 20" className="h-3 w-3 shrink-0 text-sand-500" fill="currentColor" aria-hidden>
                        <path d="M5.2 7.2a1 1 0 0 1 1.4 0L10 10.6l3.4-3.4a1 1 0 1 1 1.4 1.4l-4.1 4.1a1 1 0 0 1-1.4 0L5.2 8.6a1 1 0 0 1 0-1.4Z" />
                      </svg>
                    </>
                  }
                >
                  {(close) => (
                    <>
                      <p className="px-3 pb-1 pt-1.5 text-[11px] font-medium text-sand-500">Ask about</p>
                      {scopeOptions.map((o) => (
                        <MenuItem
                          key={o.scope.kind === "folder" ? o.scope.id : o.scope.kind}
                          onSelect={() => {
                            close();
                            chooseScope(o.scope);
                          }}
                        >
                          {o.color ? (
                            <FolderDot color={o.color} />
                          ) : (
                            <span aria-hidden className={`inline-block h-2 w-2 shrink-0 rounded-[3px] border-[1.5px] ${o.scope.kind === "unfiled" ? "border-dashed border-sand-500" : "border-sand-900"}`} />
                          )}
                          <span className="flex-1 truncate">{o.name}</span>
                          <span className="font-mono text-[11px] text-sand-500">{sameScope(o.scope, scope) ? "✓" : o.count}</span>
                        </MenuItem>
                      ))}
                    </>
                  )}
                </MenuButton>
                {pickedNames.length > 0 && (
                  <>
                    {pickedNames.slice(0, 3).map((n) => (
                      <span key={n} className="animate-pop max-w-40 truncate rounded-full bg-sand-150 px-2 py-0.5 font-medium text-sand-700">
                        {n}
                      </span>
                    ))}
                    {pickedNames.length > 3 && <span>+{pickedNames.length - 3} more</span>}
                    <button type="button" onClick={() => setSelected(new Set())} className="tap text-accent-700 hover:underline">
                      Ask all of {scopeName} instead
                    </button>
                  </>
                )}
                {messages.length > 0 && (
                  <button type="button" onClick={() => void clearChat()} className="tap ml-auto text-sand-500 hover:text-sand-800">
                    Clear chat
                  </button>
                )}
              </div>
              {error && (
                <p role="alert" className="animate-rise mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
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
              {scopeEmpty && !error && (
                <p role="status" className="animate-rise mb-2 rounded-lg border border-sand-200 bg-white px-3 py-2 text-sm text-sand-700">
                  {scopeName} has no documents yet. Move some in, or{" "}
                  <button type="button" onClick={() => chooseScope({ kind: "all" })} className="font-medium text-accent-700 hover:underline">
                    ask all documents
                  </button>
                  .
                </p>
              )}
              {dailyCapReached && !error && (
                <p role="status" className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  You&apos;ve used all {usage.questionsToday.limit} questions for today. You can ask again at {resetsAt}.
                </p>
              )}
              <div className="flex items-end gap-2 rounded-2xl border border-sand-200 bg-white p-1.5 shadow-sm transition-[border-color,box-shadow] duration-[var(--motion-base)] focus-within:border-accent-600 focus-within:ring-2 focus-within:ring-accent-100">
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
                  placeholder={
                    !documents.length
                      ? "Upload a document first, then ask"
                      : scope.kind === "all"
                        ? "Ask a question about your documents"
                        : `Ask a question about ${scopeName}`
                  }
                  className="max-h-40 min-h-10 flex-1 resize-none bg-transparent px-2.5 py-2 text-[16px] outline-none [field-sizing:content] md:text-sm"
                />
                <button
                  type="submit"
                  disabled={asking || askBlocked || !question.trim()}
                  className="btn-primary tap h-10 w-10 rounded-xl px-0"
                  aria-label="Ask"
                  title={askWaitLeft > 0 ? `You can ask again in ${shortWait(askWaitLeft)}` : undefined}
                >
                  {asking ? (
                    <Spinner />
                  ) : (
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M12 19V5M5 12l7-7 7 7" />
                    </svg>
                  )}
                </button>
              </div>
              <p className="mt-1.5 hidden text-[11px] text-sand-400 sm:block">
                Enter to ask · Shift+Enter for a new line
                {usage && ` · ${usage.questionsToday.used} of ${usage.questionsToday.limit} questions today`}
                {credits && creditsLeft !== null && (
                  <span title={`AI credits reset on ${creditsResetAt}`}>
                    {" · "}
                    <span
                      className="inline-block h-1 w-10 overflow-hidden rounded-full bg-sand-200 align-middle"
                      role="meter"
                      aria-label="AI credits left"
                      aria-valuemin={0}
                      aria-valuemax={credits.allowance}
                      aria-valuenow={creditsLeft}
                    >
                      <span
                        className={`block h-full rounded-full ${creditsOut ? "bg-amber-500" : "bg-accent-600"}`}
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
