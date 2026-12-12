import type { Chat, ChatPage, Message } from "./types";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Seconds the server asked us to wait before trying again (Retry-After), if it said. */
    public retryAfter?: number,
    /** The server's error code, e.g. "rate_limited", "document_limit", "login_locked". */
    public code?: string,
    /** The request field a 400 is about ("email", "password"), when the server names one. */
    public field?: string,
  ) {
    super(message);
  }
}

const retryAfterSeconds = (header: string | null) => {
  const wait = Number(header);
  return Number.isFinite(wait) && wait > 0 ? wait : undefined;
};

/**
 * Sent on every API request. The API refuses state-changing requests without it
 * (CSRF protection): another site can't add a custom header to a request without
 * a CORS preflight, which the API never grants.
 */
export const CSRF_HEADER = "X-Requested-With";
const CSRF_VALUE = "XMLHttpRequest";

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set(CSRF_HEADER, CSRF_VALUE);
  if (init.body && !(init.body instanceof FormData)) headers.set("content-type", "application/json");
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, headers, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check that the API is running.");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const { error, code, field } = body as { error?: string; code?: string; field?: string };
    throw new ApiError(res.status, error ?? `Request failed (${res.status}).`, retryAfterSeconds(res.headers.get("Retry-After")), code, field);
  }
  return body as T;
}

let signingOut: Promise<void> = Promise.resolve();

/**
 * Signs out without making the person wait: the caller moves to the sign-in page at
 * once while the request ends the session in the background. keepalive lets the
 * request finish even as the page changes. A failure is ignored: the server forgets
 * the session either way once it hears the request, and the next sign-in replaces
 * the cookie.
 */
export function signOutInBackground(): void {
  signingOut = api("/auth/logout", { method: "POST", keepalive: true }).then(
    () => undefined,
    () => undefined,
  );
}

/**
 * Resolves once a sign-out still in flight has finished, so its reply (which clears
 * the session cookie) can't land after a new sign-in and sign the person out again.
 */
export const signOutSettled = () => signingOut;

export const formatBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

/** The types the upload accepts, in words, for messages. Keep in step with the API's SUPPORTED_EXTENSIONS. */
export const FILE_TYPES_PHRASE = "PDF, Word, Excel, PowerPoint, HTML, text, Markdown or CSV";
/** The same list with the Office extensions spelled out, for "not a supported file type". */
export const FILE_TYPES_DETAIL = "PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), HTML, TXT, Markdown or CSV";
/** Picture extensions get their own message, since the reason (no OCR) is what people need to hear. */
export const PICTURE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".heic", ".heif", ".tif", ".tiff", ".bmp"];
/** Why a file of this extension can't be uploaded, in words for its row. */
export const unsupportedMessage = (ext: string) =>
  PICTURE_EXTENSIONS.includes(ext)
    ? "Pictures can't be read yet, because Sourced doesn't read text from images. Upload a PDF or Word file with selectable text."
    : `Not a supported file type. Upload ${FILE_TYPES_DETAIL}.`;

export type PartUnit = "page" | "slide" | "sheet";

/**
 * What a file's numbered parts are, so a citation reads "slide 3" for a deck and "sheet 2" for a
 * workbook. Other types (Word, text, HTML) have no fixed parts: their passages show no number.
 */
export const partUnit = (documentName: string): PartUnit | undefined => {
  const ext = documentName.toLowerCase().split(".").pop();
  return ext === "pdf" ? "page" : ext === "pptx" ? "slide" : ext === "xlsx" ? "sheet" : undefined;
};

/** "3 slides", "1 page". */
export const countLabel = (n: number, unit: PartUnit = "page") => `${n} ${unit}${n === 1 ? "" : "s"}`;

/** Where a passage is, in the prototype's words: "page 1", "pages 2–3", "slide 4". */
export const pagesLabel = (s: { pageStart: number; pageEnd: number }, unit: PartUnit = "page") =>
  s.pageStart === s.pageEnd ? `${unit} ${s.pageStart}` : `${unit}s ${s.pageStart}–${s.pageEnd}`;

/**
 * Upload one file with progress. onProgress gets 0-1 while the bytes are sent; the promise
 * settles when the server has read the file.
 *
 * With `direct` (the hosted demo, whose functions take request bodies up to 4.5 MB), the file
 * goes straight to private storage: the API hands out a slot for this one file, the browser
 * puts the file there, then the API reads it, indexes it and deletes the stored copy.
 */
export async function uploadFile<T>(
  path: string,
  file: File,
  onProgress: (fraction: number) => void,
  opts: { direct?: boolean; documentId?: string } = {},
): Promise<T> {
  if (!opts.direct) return uploadMultipart<T>(path, file, onProgress);
  const slot = await api<{ pathname: string; token: string }>("/uploads", {
    method: "POST",
    body: JSON.stringify({ name: file.name, size: file.size, ...(opts.documentId ? { documentId: opts.documentId } : {}) }),
  });
  const { put } = await import("@vercel/blob/client");
  try {
    await put(slot.pathname, file, {
      access: "private",
      token: slot.token,
      contentType: file.type || "application/octet-stream",
      // Parts of 8 MB go up in parallel and are retried on their own.
      multipart: file.size > 8 * 1024 * 1024,
      onUploadProgress: (p) => onProgress(Math.min(0.99, p.loaded / Math.max(1, p.total))),
    });
  } catch {
    throw new ApiError(0, "The file didn't finish uploading. Check your connection and try again.");
  }
  onProgress(1);
  return api<T>("/documents/from-upload", {
    method: "POST",
    body: JSON.stringify({ pathname: slot.pathname, name: file.name, ...(opts.documentId ? { documentId: opts.documentId } : {}) }),
  });
}

/** The multipart upload, through the API. fetch() cannot report upload progress, so this uses XHR. */
function uploadMultipart<T>(path: string, file: File, onProgress: (fraction: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api${path}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader(CSRF_HEADER, CSRF_VALUE);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.upload.onload = () => onProgress(1);
    xhr.onerror = () => reject(new ApiError(0, "Can't reach the server. Check your connection and try again."));
    xhr.onload = () => {
      let body: { error?: string; code?: string } = {};
      try {
        body = JSON.parse(xhr.responseText) as { error?: string; code?: string };
      } catch {
        body = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body as T);
      else {
        reject(
          new ApiError(xhr.status, body.error ?? `Upload failed (${xhr.status}).`, retryAfterSeconds(xhr.getResponseHeader("Retry-After")), body.code),
        );
      }
    };
    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });
}

// ---- Saved chats ----

/** One page of saved chats, newest first, optionally searched by title on the server. */
export const listChats = async (opts: { before?: string | null; q?: string } = {}) => {
  const params = new URLSearchParams();
  if (opts.before) params.set("before", opts.before);
  if (opts.q?.trim()) params.set("q", opts.q.trim());
  const qs = params.toString();
  const page = await api<Partial<ChatPage> & { chats: Chat[] }>(`/chats${qs ? `?${qs}` : ""}`);
  // An older API answered only { chats }: treat that as one complete page.
  return { chats: page.chats, nextCursor: page.nextCursor ?? null, total: page.total ?? page.chats.length } satisfies ChatPage;
};

/** An empty chat titled "New chat". Fails with code "chat_limit" past the account's limit. */
export const createChat = async () => (await api<{ chat: Chat }>("/chats", { method: "POST" })).chat;

export const renameChat = async (id: string, title: string) =>
  (await api<{ chat: Chat }>(`/chats/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ title }) })).chat;

export const deleteChat = (id: string) => api<{ ok: true }>(`/chats/${encodeURIComponent(id)}`, { method: "DELETE" });

/** One chat's questions and answers, oldest first. */
export const chatMessages = async (id: string) => (await api<{ messages: Message[] }>(`/chats/${encodeURIComponent(id)}/messages`)).messages;
