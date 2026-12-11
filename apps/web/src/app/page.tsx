"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppView, SAMPLE_CONTRACT, type ThreadItem } from "@/components/AppView";
import { LaunchScreen } from "@/components/Loading";
import type { AnswerScope } from "@/components/MessageView";
import { type BatchView, colorFor, type FolderSuggestionView, type UploadItem } from "@/components/Sidebar";
import { useToasts } from "@/components/Toasts";
import { deadlineIn, useConfirm, useSecondsLeft } from "@/components/ui";
import { api, ApiError, chatMessages, signOutInBackground, deleteChat as deleteChatApi, FILE_TYPES_DETAIL, FILE_TYPES_PHRASE, listChats, renameChat as renameChatApi, uploadFile } from "@/lib/api";
import { afterExit, MOTION } from "@/lib/motion";
import { sameScope, scopeInfo } from "@/lib/scope";
import { FOLDER_HEX } from "@/lib/sx";
import type { AskResponse, Chat, DocumentInfo, Features, Folder, FolderList, Message, Scope, Usage, User } from "@/lib/types";

const SAMPLES = [
  { file: "northwind-msa.pdf", as: SAMPLE_CONTRACT },
  { file: "vendor-onboarding-notes.txt", as: "vendor-onboarding-notes.txt" },
];
const SAMPLE_REVISION = { file: "northwind-msa-revision-2.pdf", as: SAMPLE_CONTRACT };
const DEFAULT_FOLDER_LIMIT = 20;
/** Files uploaded at the same time in a batch; each is still its own request. */
const PARALLEL_UPLOADS = 4;
/** A pick of this many files or more gets the batch panel. */
const BATCH_MIN = 3;

const byName = (a: Folder, b: Folder) => a.name.toLowerCase().localeCompare(b.name.toLowerCase());
const plainFolder = ({ id, name, color, createdAt }: Folder): Folder => ({ id, name, color, createdAt });

// What this browser remembers between visits: which scope each answer used, and the first-run steps.
const KEY_SCOPES = "sourced.answerScopes";
const KEY_OPENED = "sourced.openedSource";
const KEY_VERIFIED = "sourced.firstVerified";
const readJson = <T,>(key: string, fallback: T): T => {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (key: string, value: unknown) => {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage may be full or off; this is only a convenience.
  }
};

interface Divider {
  id: string;
  /** The message it follows, or null before any. */
  after: string | null;
  text: string;
  dot: React.CSSProperties;
}

export default function Home() {
  const router = useRouter();
  const { confirm, confirmOpen, confirmDialog } = useConfirm();
  const { toast, toastView } = useToasts();
  const [user, setUser] = useState<User | null>(null);
  const [features, setFeatures] = useState<Features | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [bootAttempt, setBootAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  // Set from Retry-After when the server rate-limits questions.
  const [askWaitUntil, setAskWaitUntil] = useState<number | null>(null);
  const askWaitLeft = useSecondsLeft(askWaitUntil);
  const [documents, setDocuments] = useState<DocumentInfo[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [folderLimit, setFolderLimit] = useState(DEFAULT_FOLDER_LIMIT);
  const [scope, setScope] = useState<Scope>({ kind: "all" });
  const [messages, setMessages] = useState<Message[]>([]);
  // Saved chats, newest first, and the one on screen: null is a new chat the server makes on its first question.
  const [chats, setChats] = useState<Chat[]>([]);
  // Chats come 50 at a time: the cursor for the next page and how many the account has.
  const [chatCursor, setChatCursorState] = useState<string | null>(null);
  const chatCursorRef = useRef<string | null>(null);
  const setChatCursor = (c: string | null) => {
    chatCursorRef.current = c;
    setChatCursorState(c);
  };
  const [chatTotal, setChatTotal] = useState(0);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  // Bumped whenever another chat comes on screen, so a late answer or load for the old one is not shown here.
  const viewSeq = useRef(0);
  const [askingIn, setAskingIn] = useState<number | null>(null);
  const [view, setView] = useState(0);
  const [dividers, setDividers] = useState<Divider[]>([]);
  const [freshId, setFreshId] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const [suggestions, setSuggestions] = useState<Map<string, FolderSuggestionView>>(new Map());
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [batch, setBatch] = useState<{ ids: string[]; skipped: number; limit: number } | null>(null);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [stage, setStage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [answerScopes, setAnswerScopes] = useState<Record<string, AnswerScope>>(() => readJson(KEY_SCOPES, {}));
  const [openedSource, setOpenedSource] = useState<boolean>(() => readJson(KEY_OPENED, false));
  const [glowId, setGlowId] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const versionInput = useRef<HTMLInputElement>(null);
  const versionTarget = useRef<DocumentInfo | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const stageTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  // Latest lists for actions that finish later (an Undo in a toast, a move after a create).
  const docsRef = useRef(documents);
  const foldersRef = useRef(folders);
  const usageRef = useRef(usage);
  const scopeRef = useRef(scope);
  useEffect(() => {
    docsRef.current = documents;
    foldersRef.current = folders;
    usageRef.current = usage;
    scopeRef.current = scope;
  }, [documents, folders, usage, scope]);

  const loadDocuments = useCallback(async () => {
    const res = await api<{ documents: DocumentInfo[] }>("/documents");
    setDocuments(res.documents);
    docsRef.current = res.documents;
    return res.documents;
  }, []);

  /** The list, newest first. A failure leaves the list as it was: chats are a convenience, not the app. */
  const loadChats = useCallback(async () => {
    const page = await listChats();
    setChats(page.chats);
    setChatCursor(page.nextCursor);
    setChatTotal(page.total);
    return page.chats;
  }, []);
  /** The next 50 saved chats, appended (History's Show more). */
  const loadMoreChats = useCallback(async () => {
    if (!chatCursorRef.current) return;
    try {
      const page = await listChats({ before: chatCursorRef.current });
      setChats((list) => [...list, ...page.chats.filter((c) => !list.some((x) => x.id === c.id))]);
      setChatCursor(page.nextCursor);
      setChatTotal(page.total);
    } catch {
      toast("Couldn't load more chats. Try again in a moment.", { tone: "error" });
    }
  }, [toast]);
  const searchChats = useCallback((q: string, before?: string | null) => listChats({ q, before }), []);

  /** Puts a chat on screen (or a new, empty one for null). */
  const showChat = useCallback(async (id: string | null) => {
    viewSeq.current += 1;
    const seq = viewSeq.current;
    setView(seq);
    setActiveChatId(id);
    setDividers([]);
    setFreshId(null);
    setError(null);
    if (!id) {
      setMessages([]);
      return true;
    }
    const list = await chatMessages(id);
    if (viewSeq.current === seq) setMessages(list);
    return true;
  }, []);

  const loadFolders = useCallback(async () => {
    const res = await api<FolderList>("/folders");
    setFolders(res.folders.map(plainFolder));
    setFolderLimit(res.limit);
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
        const [, list] = await Promise.all([
          loadDocuments(),
          loadChats().catch(() => {
            toast("Couldn't load your past chats. Questions you ask now still work.", { tone: "error" });
            return [] as Chat[];
          }),
          loadFolders(),
        ]);
        // The most recent chat opens; with none, an empty new chat.
        await showChat(list[0]?.id ?? null).catch(() => showChat(null));
        setReady(true);
      } catch (err) {
        setBootError((err as Error).message);
      }
    })();
  }, [router, loadDocuments, loadChats, showChat, loadFolders, toast, bootAttempt]);

  // Overviews are written in the background after an upload; check back a few times.
  const summaryPolls = useRef(0);
  useEffect(() => {
    if (!features?.answers || !documents.some((d) => !d.summary) || summaryPolls.current >= 24) return;
    const t = setTimeout(() => {
      summaryPolls.current += 1;
      void loadDocuments().catch(() => {});
    }, 5000);
    return () => clearTimeout(t);
  }, [documents, features, loadDocuments]);

  useEffect(() => () => stageTimers.current.forEach(clearTimeout), []);

  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);

  function chooseScope(next: Scope) {
    if (sameScope(next, scope)) return;
    const info = scopeInfo(next, documents, folders);
    setScope(next);
    setError(null);
    if (messages.length) {
      setDividers((list) => [...list, { id: `div-${Date.now()}`, after: messages[messages.length - 1]?.id ?? null, text: `Now asking ${info.phrase}`, dot: info.dot }]);
    }
  }

  // ---- Folders: every change shows at once and is rolled back if the server says no. ----

  async function moveDocument(documentId: string, folderId: string | null, opts: { quiet?: boolean } = {}) {
    const doc = docsRef.current.find((d) => d.id === documentId);
    if (!doc || doc.folderId === folderId) return true;
    const before = doc.folderId;
    const apply = (to: string | null) => {
      setDocuments((list) => list.map((d) => (d.id === documentId ? { ...d, folderId: to } : d)));
      docsRef.current = docsRef.current.map((d) => (d.id === documentId ? { ...d, folderId: to } : d));
    };
    apply(folderId);
    setSuggestions((m) => {
      if (!m.has(documentId)) return m;
      const next = new Map(m);
      next.delete(documentId);
      return next;
    });
    try {
      await api(`/documents/${documentId}/folder`, { method: "PUT", body: JSON.stringify({ folderId }) });
      if (!opts.quiet) {
        const where = folderId ? (foldersRef.current.find((f) => f.id === folderId)?.name ?? "the folder") : null;
        toast(where ? `${doc.name} moved to ${where}.` : `${doc.name} is no longer in a folder.`);
      }
      return true;
    } catch (err) {
      apply(before);
      toast(`Couldn't move ${doc.name}. ${(err as Error).message}`, { tone: "error" });
      return false;
    }
  }

  /**
   * Several documents to one folder (or Unfiled) in one request, from select mode. Shows at once,
   * rolls back if the server says no, and offers Undo, which puts each file back where it was.
   */
  async function moveMany(documentIds: string[], folderId: string | null, opts: { quiet?: boolean; folderName?: string } = {}) {
    const moving = docsRef.current.filter((d) => documentIds.includes(d.id) && d.folderId !== folderId);
    if (!moving.length) return true;
    const before = new Map(moving.map((d) => [d.id, d.folderId]));
    const apply = (to: (id: string) => string | null) => {
      const next = (list: DocumentInfo[]) => list.map((d) => (before.has(d.id) ? { ...d, folderId: to(d.id) } : d));
      setDocuments(next);
      docsRef.current = next(docsRef.current);
    };
    apply(() => folderId);
    setSuggestions((m) => {
      if (!moving.some((d) => m.has(d.id))) return m;
      const next = new Map(m);
      for (const d of moving) next.delete(d.id);
      return next;
    });
    const what = moving.length === 1 ? moving[0].name : `${moving.length} documents`;
    try {
      await api("/documents/move", { method: "POST", body: JSON.stringify({ documentIds: moving.map((d) => d.id), folderId }) });
      if (!opts.quiet) {
        const where = folderId ? (opts.folderName ?? foldersRef.current.find((f) => f.id === folderId)?.name ?? "the folder") : null;
        toast(where ? `Moved ${what} to ${where}.` : `Took ${what} out of their folders.`, {
          actions: [
            {
              label: "Undo",
              primary: true,
              onClick: () => {
                // One request per folder they came from.
                const groups = new Map<string | null, string[]>();
                for (const [id, from] of before) groups.set(from, [...(groups.get(from) ?? []), id]);
                for (const [from, ids] of groups) void moveMany(ids, from, { quiet: true });
              },
            },
          ],
        });
      }
      return true;
    } catch (err) {
      apply((id) => before.get(id) ?? null);
      toast(`Couldn't move ${what}. ${(err as Error).message}`, { tone: "error" });
      if (err instanceof ApiError && err.code === "folder_not_found") void loadFolders().catch(() => {});
      return false;
    }
  }

  async function createFolderAndMove(name: string, documentIds: string[]) {
    const made = await createFolder(name, undefined, { quiet: true });
    if (made) await moveMany(documentIds, made.id, { folderName: made.name });
  }

  async function createFolder(name: string, moveDocumentId?: string, opts: { quiet?: boolean } = {}): Promise<Folder | null> {
    const temp: Folder = { id: `temp-${Date.now()}-${Math.random()}`, name, color: colorFor(name, foldersRef.current), createdAt: new Date().toISOString(), pending: true };
    setFolders((list) => [...list, temp].sort(byName));
    foldersRef.current = [...foldersRef.current, temp];
    try {
      const res = await api<{ folder: Folder } & FolderList>("/folders", { method: "POST", body: JSON.stringify({ name, color: temp.color }) });
      const made = plainFolder(res.folder);
      setFolders((list) => list.map((f) => (f.id === temp.id ? made : f)).sort(byName));
      foldersRef.current = foldersRef.current.map((f) => (f.id === temp.id ? made : f));
      setFolderLimit(res.limit);
      if (moveDocumentId) {
        await moveDocument(moveDocumentId, made.id, { quiet: true });
        const doc = docsRef.current.find((d) => d.id === moveDocumentId);
        if (!opts.quiet && doc) toast(`${doc.name} moved to ${made.name}.`);
      }
      return made;
    } catch (err) {
      setFolders((list) => list.filter((f) => f.id !== temp.id));
      foldersRef.current = foldersRef.current.filter((f) => f.id !== temp.id);
      toast(`Couldn't make "${name}". ${(err as Error).message}`, { tone: "error" });
      if (err instanceof ApiError && err.code === "folder_limit") void loadFolders().catch(() => {});
      return null;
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
    // "Its file is", "Its 3 files are": one file reads as a sentence, not "1 file are".
    const its = inside === 1 ? "Its file is" : `Its ${inside} files are`;
    const ok = await confirm({
      title: `Delete the folder ${folder.name}?`,
      body:
        inside > 0
          ? `Only the folder goes. ${inside === 1 ? "Its file stays" : `Its ${inside} files stay`} in All documents and searchable; no document is deleted.`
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
      toast(inside > 0 ? `Deleted ${folder.name}. ${its} still in All documents.` : `Deleted ${folder.name}.`);
    } catch (err) {
      setFolders(beforeFolders);
      setDocuments(beforeDocs);
      toast(`Couldn't delete ${folder.name}. ${(err as Error).message}`, { tone: "error" });
    }
  }

  /** The folder a suggestion names, made if it doesn't exist yet. */
  async function folderForSuggestion(s: FolderSuggestionView): Promise<Folder | null> {
    const existing = foldersRef.current.find((f) => !f.pending && (f.id === s.folderId || f.name.toLowerCase() === s.name.toLowerCase()));
    return existing ?? (await createFolder(s.name, undefined, { quiet: true }));
  }

  async function acceptSuggestion(doc: DocumentInfo, s: FolderSuggestionView) {
    const folder = await folderForSuggestion(s);
    if (folder) await moveDocument(doc.id, folder.id);
  }

  /** "File N by suggestion": every pending suggestion at once, with one Undo. */
  async function fileAll() {
    const moving = documents.filter((d) => !d.folderId && suggestions.has(d.id));
    const used = new Set<string>();
    const moved: string[] = [];
    for (const d of moving) {
      const s = suggestions.get(d.id)!;
      const folder = await folderForSuggestion(s);
      if (!folder) continue;
      if (await moveDocument(d.id, folder.id, { quiet: true })) {
        used.add(folder.id);
        moved.push(d.id);
      }
    }
    if (!moved.length) return;
    toast(`Filed ${moved.length} file${moved.length === 1 ? "" : "s"} into ${used.size} folder${used.size === 1 ? "" : "s"}.`, {
      actions: [
        {
          label: "Undo",
          primary: true,
          onClick: () => {
            for (const id of moved) void moveDocument(id, null, { quiet: true });
          },
        },
      ],
    });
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

  const patchUpload = (id: string, patch: Partial<UploadItem>) => setUploads((list) => list.map((u) => (u.id === id ? { ...u, ...patch } : u)));

  async function upload(picked: File[], opts: { target?: DocumentInfo; samples?: boolean } = {}) {
    if (!features || !picked.length) return;
    const { target } = opts;
    if (!target && batch && uploads.some((u) => batch.ids.includes(u.id) && (u.stage === "queued" || u.stage === "sending" || u.stage === "reading" || u.stage === "indexing"))) {
      toast("A batch is still uploading.");
      return;
    }
    const u = usageRef.current;
    const room = target || !u ? picked.length : Math.max(0, u.documents.limit - u.documents.used);
    if (!target && u && room <= 0) {
      toast(`You have ${u.documents.used} of ${u.documents.limit} documents. Delete some to upload more.`);
      return;
    }
    const files = picked.slice(0, room);
    const skipped = picked.length - files.length;
    // New files go into the folder being viewed, so "upload into Legal" is one step.
    const intoFolder = !target && scope.kind === "folder" ? scope.id : null;
    const items: UploadItem[] = files.map((f) => ({
      id: `${f.name}-${Math.random()}`,
      name: target ? target.name : f.name,
      stage: "queued",
      progress: 0,
      message: "Waiting",
      targetId: target?.id,
    }));
    const isBatch = items.length >= BATCH_MIN;
    if (isBatch) setBatch({ ids: items.map((i) => i.id), skipped, limit: u?.documents.limit ?? 100 });
    setUploads((list) => [...items, ...list.filter((x) => x.stage !== "done")]);

    let stopped: string | null = null;
    const results: { item: UploadItem; ok: boolean; message: string; document?: DocumentInfo }[] = [];

    const one = async (i: number) => {
      const file = files[i];
      const id = items[i].id;
      if (stopped) {
        patchUpload(id, { stage: "error", message: stopped });
        return;
      }
      const ext = `.${file.name.toLowerCase().split(".").pop() ?? ""}`;
      if (!features.fileTypes.includes(ext)) {
        const message = `Not a supported file type. Upload ${FILE_TYPES_DETAIL}.`;
        patchUpload(id, { stage: "error", message });
        results.push({ item: items[i], ok: false, message });
        return;
      }
      if (file.size > features.maxUploadMb * 1024 * 1024) {
        const message = `Over the ${features.maxUploadMb} MB file limit.`;
        patchUpload(id, { stage: "error", message });
        results.push({ item: items[i], ok: false, message });
        return;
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
              patchUpload(id, { stage: "reading", progress: 1, message: "Reading and indexing" });
              clearTimeout(indexTimer);
              indexTimer = setTimeout(() => setUploads((list) => list.map((x) => (x.id === id && x.stage === "reading" ? { ...x, stage: "indexing" } : x))), 900);
            },
            { direct: features.directUpload, documentId: target?.id },
          );
          clearTimeout(indexTimer);
          setUsage(res.usage);
          usageRef.current = res.usage;
          const isNew = !res.duplicate && !res.replaced;
          if (isNew && intoFolder) await api(`/documents/${res.document.id}/folder`, { method: "PUT", body: JSON.stringify({ folderId: intoFolder }) }).catch(() => {});
          else if (isNew) void suggestFor(res.document.id);
          const message = res.duplicate
            ? `Already uploaded as ${res.document.name}. Nothing new to add.`
            : res.replaced
              ? `${res.document.name} is now version ${res.version}. Answers use only this version.`
              : `${res.document.name} is ready.`;
          await loadDocuments().catch(() => {});
          patchUpload(id, { stage: "done", message, documentId: res.document.id });
          results.push({ item: items[i], ok: true, message, document: res.document });
        } catch (err) {
          clearTimeout(indexTimer);
          const status = err instanceof ApiError ? err.status : 0;
          // 429: the server paces big batches. 503: on the hosted demo another save landed first and nothing was kept.
          if ((status === 429 || status === 503) && attempt < 5) {
            const wait = status === 429 ? ((err as ApiError).retryAfter ?? 10) : 2;
            patchUpload(id, { stage: "sending", progress: 0, message: status === 429 ? "Waiting to retry" : "Retrying" });
            await new Promise((r) => setTimeout(r, wait * 1000));
            continue;
          }
          let message = (err as Error).message;
          if (status === 409 && attempt > 0) {
            // A retry that finds the file already there means an earlier attempt did land.
            await loadDocuments().catch(() => {});
            patchUpload(id, { stage: "done", message: "Ready" });
            results.push({ item: items[i], ok: true, message: "Ready" });
            break;
          }
          if (err instanceof ApiError && (err.code === "document_limit" || err.code === "storage_quota")) {
            stopped = err.code === "document_limit" ? "Not uploaded: the document limit is reached." : "Not uploaded: storage is full.";
            void api<{ usage: Usage }>("/usage").then((r) => setUsage(r.usage)).catch(() => {});
          } else if (status === 401) {
            router.replace("/login");
          }
          message = message || "Upload failed.";
          patchUpload(id, { stage: "error", message });
          results.push({ item: items[i], ok: false, message });
        }
        break;
      }
    };

    let next = 0;
    const worker = async () => {
      while (next < files.length) await one(next++);
    };
    await Promise.all(Array.from({ length: Math.min(target ? 1 : PARALLEL_UPLOADS, files.length) }, worker));
    summaryPolls.current = 0;

    if (opts.samples) {
      if (results.every((r) => r.ok)) toast("Samples are ready. File them into folders, or just ask.");
    } else if (!isBatch) {
      const done = results.filter((r) => r.ok);
      if (done.length === 1 && results.length === 1 && done[0].document) {
        const doc = done[0].document;
        if (done[0].message.endsWith("is ready.")) {
          const current = scopeInfo(scopeRef.current, docsRef.current, foldersRef.current);
          toast(done[0].message, {
            actions: [
              { label: "Chat with this file", primary: true, onClick: () => setScopeFromToast({ kind: "doc", id: doc.id }) },
              { label: `Keep ${current.name}`, onClick: () => {} },
            ],
          });
        } else toast(done[0].message);
      } else if (done.length > 1) toast(`${done.length} files are ready.`);
    }
    if (target) {
      // A new version shows its progress on the document's own row, so a failure is told in a toast.
      const failed = results.find((r) => !r.ok);
      if (failed) toast(`Couldn't upload a new version of ${target.name}. ${failed.message}`, { tone: "error" });
      setUploads((list) => list.filter((x) => !items.some((it) => it.id === x.id)));
      return;
    }
    // Single uploads leave the list once their document row is there; a batch keeps its rows for the panel.
    if (!isBatch) setUploads((list) => list.filter((x) => !(items.some((it) => it.id === x.id) && x.stage === "done")));
  }

  // A toast's action runs after the render it came from, so it reads the latest lists.
  const chooseRef = useRef(chooseScope);
  useEffect(() => {
    chooseRef.current = chooseScope;
  });
  const setScopeFromToast = (s: Scope) => chooseRef.current(s);

  function dismissBatch() {
    if (batch) setUploads((list) => list.filter((x) => !(batch.ids.includes(x.id) && x.stage === "done")));
    setBatch(null);
  }

  async function loadSamples(samples: { file: string; as: string }[]) {
    try {
      const picked = await Promise.all(
        samples.map(async (s) => {
          const res = await fetch(`/samples/${s.file}`);
          return new File([await res.blob()], s.as, { type: res.headers.get("content-type") ?? "" });
        }),
      );
      const target = samples.length === 1 ? documents.find((d) => d.name === samples[0].as) : undefined;
      await upload(picked, target ? { target } : { samples: true });
    } catch {
      toast("Couldn't load the sample documents.", { tone: "error" });
    }
  }

  function pickedFolder(list: FileList) {
    const all = Array.from(list).filter((f) => !f.name.startsWith("."));
    const usable = all.filter((f) => features?.fileTypes.includes(`.${f.name.toLowerCase().split(".").pop() ?? ""}`));
    if (!usable.length) {
      toast(`That folder has no ${FILE_TYPES_PHRASE} files.`);
      return;
    }
    if (usable.length < all.length) toast(`Skipping ${all.length - usable.length} files that aren't ${FILE_TYPES_PHRASE}.`);
    void upload(usable);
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
      const [res] = await Promise.all([api<{ usage: Usage }>(`/documents/${doc.id}`, { method: "DELETE" }), afterExit(MOTION.panel)]);
      setUsage(res.usage);
      // Answers that quoted it are gone from the open chat too.
      const seq = viewSeq.current;
      const [, list] = await Promise.all([loadDocuments(), activeChatId ? chatMessages(activeChatId).catch(() => null) : Promise.resolve(null)]);
      if (list && viewSeq.current === seq) setMessages(list);
      void loadChats().catch(() => {});
      unmark();
      if (scope.kind === "doc" && scope.id === doc.id) setScope({ kind: "all" });
      toast(`Deleted ${doc.name}. Answers that quoted it are gone too.`);
    } catch (err) {
      unmark();
      toast(`Couldn't delete ${doc.name}. ${(err as Error).message}`, { tone: "error" });
    }
  }

  /** Select mode's Delete: one confirm, one request, everything derived from each file goes too. */
  async function removeDocuments(ids: string[], onConfirmed: () => void) {
    const docs = docsRef.current.filter((d) => ids.includes(d.id));
    if (!docs.length) return;
    const one = docs.length === 1 ? docs[0] : null;
    const ok = await confirm(
      one
        ? {
            title: `Delete ${one.name}?`,
            body: "Its text, every version, its search index and any answers that quoted it are deleted for good.",
            confirmLabel: "Delete document",
            danger: true,
          }
        : {
            title: `Delete ${docs.length} documents?`,
            body: "Their text, versions, search index and any answers that quoted them are deleted for good.",
            confirmLabel: `Delete ${docs.length} documents`,
            danger: true,
          },
    );
    if (!ok) return;
    onConfirmed();
    const gone = new Set(docs.map((d) => d.id));
    const mark = (on: boolean) =>
      setLeaving((s) => {
        const next = new Set(s);
        for (const id of gone) {
          if (on) next.add(id);
          else next.delete(id);
        }
        return next;
      });
    mark(true);
    const what = one ? one.name : `${docs.length} documents`;
    try {
      const [res] = await Promise.all([
        api<{ usage: Usage; deleted: string[] }>("/documents/delete", { method: "POST", body: JSON.stringify({ documentIds: [...gone] }) }),
        afterExit(MOTION.panel),
      ]);
      setUsage(res.usage);
      // Answers that quoted them are gone from the open chat too.
      const seq = viewSeq.current;
      const [, list] = await Promise.all([loadDocuments(), activeChatId ? chatMessages(activeChatId).catch(() => null) : Promise.resolve(null)]);
      if (list && viewSeq.current === seq) setMessages(list);
      void loadChats().catch(() => {});
      mark(false);
      if (scopeRef.current.kind === "doc" && gone.has(scopeRef.current.id)) setScope({ kind: "all" });
      toast(`Deleted ${what}. Answers that quoted ${one ? "it" : "them"} are gone too.`);
    } catch (err) {
      mark(false);
      toast(`Couldn't delete ${what}. ${(err as Error).message}`, { tone: "error" });
      void loadDocuments().catch(() => {});
    }
  }

  // ---- Asking ----

  async function ask(text: string) {
    const q = text.trim();
    if (!q || asking || askWaitLeft > 0) return;
    const info = scopeInfo(scope, documents, folders);
    if (!documents.length) {
      toast("Upload a document first, or try the samples.");
      return;
    }
    if (info.n === 0) {
      setError(`${info.name} has no documents yet. Move some in, or ask all documents.`);
      return;
    }
    const seq = viewSeq.current;
    const chatId = activeChatId;
    const askedAt = Date.now();
    setAsking(true);
    setAskingIn(seq);
    setStage(0);
    stageTimers.current.forEach(clearTimeout);
    stageTimers.current = [setTimeout(() => setStage(1), 800), setTimeout(() => setStage(2), 1500)];
    setError(null);
    setQuestion("");
    setFreshId(null);
    setMessages((m) => [...m, { id: "pending", role: "user", content: q, status: null, createdAt: new Date().toISOString(), sources: [] }]);
    const conv = chatId ? { conversationId: chatId } : {};
    const body =
      scope.kind === "folder"
        ? { question: q, folderId: scope.id, ...conv }
        : scope.kind === "doc"
          ? { question: q, documentIds: [scope.id], ...conv }
          : { question: q, ...conv };
    try {
      const res = await api<AskResponse>("/chat", { method: "POST", body: JSON.stringify(body) });
      setUsage(res.usage);
      // The server made the chat on its first question, or moved it to the top: refresh the list.
      const listed = loadChats().catch(() => null);
      if (viewSeq.current !== seq) {
        // Another chat is on screen now; the answer is saved in its own chat.
        setMessages((m) => m.filter((x) => x.id !== "pending"));
        stageTimers.current.forEach(clearTimeout);
        setAsking(false);
        setAskingIn(null);
        return;
      }
      if (!chatId && res.conversationId) setActiveChatId(res.conversationId);
      else if (!chatId) {
        // A server that doesn't name the chat yet: the newest chat, made by this question, is the one on screen.
        void listed.then((list) => {
          const made = list?.[0];
          if (made && viewSeq.current === seq && Date.parse(made.createdAt) >= askedAt - 60_000) setActiveChatId((id) => id ?? made.id);
        });
      }
      const answer = res.messages.find((x) => x.role === "assistant");
      if (answer) {
        const folder = scope.kind === "folder" ? folderById.get(scope.id) : undefined;
        const entry: AnswerScope = { phrase: info.phrase, count: info.count, kind: scope.kind, color: folder ? FOLDER_HEX[folder.color] : undefined };
        setAnswerScopes((all) => {
          const next = Object.fromEntries([...Object.entries(all), [answer.id, entry]].slice(-300));
          writeJson(KEY_SCOPES, next);
          return next;
        });
      }
      setMessages((m) => [...m.filter((x) => x.id !== "pending"), ...res.messages]);
      setFreshId(answer?.id ?? null);
    } catch (err) {
      setMessages((m) => m.filter((x) => x.id !== "pending"));
      if (viewSeq.current === seq) setQuestion(q);
      if (err instanceof ApiError && err.status === 401) router.replace("/login");
      if (err instanceof ApiError && err.status === 429 && err.retryAfter) setAskWaitUntil(deadlineIn(err.retryAfter));
      if (err instanceof ApiError && err.code === "out_of_credits") void api<{ usage: Usage }>("/usage").then((r) => setUsage(r.usage)).catch(() => {});
      if (err instanceof ApiError && (err.code === "folder_empty" || err.code === "folder_not_found")) void loadFolders().catch(() => {});
      if (viewSeq.current === seq) setError((err as Error).message);
    }
    stageTimers.current.forEach(clearTimeout);
    setAsking(false);
    setAskingIn(null);
    composer.current?.focus();
  }

  function revealed(id: string) {
    const m = messages.find((x) => x.id === id);
    if (!m || m.status !== "answered" || readJson(KEY_VERIFIED, false)) return;
    writeJson(KEY_VERIFIED, true);
    setGlowId(id);
    setTimeout(() => toast("Your first sourced answer. Every quote in it matched the file word for word."), 500);
  }

  function sourceOpened() {
    if (openedSource) return;
    setOpenedSource(true);
    writeJson(KEY_OPENED, true);
    setTimeout(() => toast("That's the whole loop: upload, ask, check the source."), 600);
  }

  function signOut() {
    // Leave at once; the session ends on the server in the background.
    signOutInBackground();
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

  // ---- Saved chats ----

  /** New chat: an empty screen. Nothing is deleted; the server makes the chat on its first question. */
  function newChat() {
    void showChat(null);
  }

  async function openChat(chat: Chat) {
    const before = activeChatId;
    try {
      await showChat(chat.id);
    } catch (err) {
      toast(`Couldn't open “${chat.title}”. ${(err as Error).message}`, { tone: "error" });
      void showChat(before).catch(() => showChat(null));
    }
  }

  async function renameChat(chat: Chat, title: string) {
    setChats((list) => list.map((c) => (c.id === chat.id ? { ...c, title } : c)));
    try {
      const saved = await renameChatApi(chat.id, title);
      setChats((list) => list.map((c) => (c.id === chat.id ? saved : c)));
    } catch (err) {
      setChats((list) => list.map((c) => (c.id === chat.id ? { ...c, title: chat.title } : c)));
      toast(`Couldn't rename “${chat.title}”. ${(err as Error).message}`, { tone: "error" });
    }
  }

  async function deleteChat(chat: Chat) {
    const wasActive = chat.id === activeChatId;
    setChats((list) => list.filter((c) => c.id !== chat.id));
    setChatTotal((n) => Math.max(0, n - 1));
    // Deleting the chat on screen starts a new, empty one.
    if (wasActive) void showChat(null);
    try {
      await deleteChatApi(chat.id);
      toast(`Deleted the chat “${chat.title}”.`);
    } catch (err) {
      setChats((list) => [...list.filter((c) => c.id !== chat.id), chat].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)));
      setChatTotal((n) => n + 1);
      toast(`Couldn't delete “${chat.title}”. ${(err as Error).message}`, { tone: "error" });
    }
  }

  if (!user || !features || !ready) {
    return (
      <LaunchScreen
        error={bootError}
        onRetry={() => {
          setBootError(null);
          setBootAttempt((n) => n + 1);
        }}
      />
    );
  }

  const thread: ThreadItem[] = [];
  for (const d of dividers.filter((x) => x.after === null)) thread.push({ kind: "divider", id: d.id, text: d.text, dot: d.dot });
  for (const m of messages) {
    thread.push({ kind: "message", message: m });
    for (const d of dividers.filter((x) => x.after === m.id)) thread.push({ kind: "divider", id: d.id, text: d.text, dot: d.dot });
  }

  const batchItems = batch ? uploads.filter((x) => batch.ids.includes(x.id)) : [];
  const batchView: BatchView | null = batch
    ? {
        total: batch.ids.length,
        done: batchItems.filter((x) => x.stage === "done").length,
        failed: batchItems.filter((x) => x.stage === "error").length,
        skipped: batch.skipped,
        limit: batch.limit,
        finished: batchItems.every((x) => x.stage === "done" || x.stage === "error"),
        pendingSuggestions: documents.filter((d) => !d.folderId && suggestions.has(d.id)).length,
      }
    : null;
  const accept = features.fileTypes.join(",");

  return (
    <>
      <input
        ref={fileInput}
        type="file"
        multiple
        accept={accept}
        hidden
        onChange={(e) => {
          if (e.target.files?.length) void upload(Array.from(e.target.files));
          e.target.value = "";
        }}
      />
      <input
        ref={(el) => {
          folderInput.current = el;
          el?.setAttribute("webkitdirectory", "");
        }}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files?.length) pickedFolder(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={versionInput}
        type="file"
        accept={accept}
        hidden
        onChange={(e) => {
          if (e.target.files?.length && versionTarget.current) void upload(Array.from(e.target.files), { target: versionTarget.current });
          e.target.value = "";
        }}
      />
      <AppView
        user={user}
        features={features}
        usage={usage}
        documents={documents}
        folders={folders}
        folderLimit={folderLimit}
        scope={scope}
        uploads={uploads}
        suggestions={suggestions}
        leaving={leaving}
        batch={batchView}
        thread={thread}
        chats={chats}
        chatsMore={chatCursor ? Math.max(0, chatTotal - chats.length) : 0}
        onLoadMoreChats={loadMoreChats}
        onSearchChats={searchChats}
        activeChatId={activeChatId}
        freshId={freshId}
        answerScopes={answerScopes}
        glowId={glowId}
        asking={asking}
        askingHere={askingIn === view}
        stage={stage}
        question={question}
        error={error}
        askWait={askWaitLeft}
        steps={[
          documents.length > 0,
          chats.length > 0 || messages.some((m) => m.role === "assistant" && (m.status === "answered" || m.status === "partial")),
          openedSource,
        ]}
        confirmOpen={confirmOpen}
        confirmDialog={confirmDialog}
        toastView={toastView}
        composerRef={composer}
        onScope={chooseScope}
        onChooseScopeAll={() => chooseScope({ kind: "all" })}
        onNewChat={newChat}
        onOpenChat={(c) => void openChat(c)}
        onRenameChat={(c, title) => void renameChat(c, title)}
        onDeleteChat={(c) => void deleteChat(c)}
        onPickFile={() => fileInput.current?.click()}
        onPickFolder={() => folderInput.current?.click()}
        onQuestion={(q) => {
          setQuestion(q);
          if (error && !askWaitLeft) setError(null);
        }}
        onAsk={(q) => void ask(q)}
        onLoadSamples={() => void loadSamples(SAMPLES)}
        onSampleRevision={() => void loadSamples([SAMPLE_REVISION])}
        onMove={(id, folderId) => void moveDocument(id, folderId)}
        onMoveMany={(ids, folderId) => void moveMany(ids, folderId)}
        onCreateFolderAndMove={(name, ids) => void createFolderAndMove(name, ids)}
        onDeleteMany={(ids, onConfirmed) => void removeDocuments(ids, onConfirmed)}
        onCreateFolder={(name, docId) => void createFolder(name, docId)}
        onRenameFolder={(f, name) => void renameFolder(f, name)}
        onDeleteFolder={(f) => void deleteFolder(f)}
        onAccept={(doc, s) => void acceptSuggestion(doc, s)}
        onFileAll={() => void fileAll()}
        onDismissBatch={dismissBatch}
        onRemoveUpload={(id) => setUploads((list) => list.filter((x) => x.id !== id))}
        onPickVersion={(doc) => {
          versionTarget.current = doc;
          versionInput.current?.click();
        }}
        onDelete={(doc) => void removeDocument(doc)}
        onDropFiles={(list) => void upload(Array.from(list))}
        onSignOut={signOut}
        onDeleteAccount={() => void deleteAccount()}
        onSourceOpened={sourceOpened}
        onRevealed={revealed}
      />
    </>
  );
}
