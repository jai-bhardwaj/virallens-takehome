export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Seconds the server asked us to wait before trying again (Retry-After), if it said. */
    public retryAfter?: number,
    /** The server's error code, e.g. "rate_limited", "document_limit", "login_locked". */
    public code?: string,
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
    const { error, code } = body as { error?: string; code?: string };
    throw new ApiError(res.status, error ?? `Request failed (${res.status}).`, retryAfterSeconds(res.headers.get("Retry-After")), code);
  }
  return body as T;
}

export const formatBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

export const pagesLabel = (s: { pageStart: number; pageEnd: number }) =>
  s.pageStart === s.pageEnd ? `p. ${s.pageStart}` : `pp. ${s.pageStart}-${s.pageEnd}`;

/**
 * Upload one file with progress. fetch() cannot report upload progress, so this uses XHR.
 * onProgress gets 0-1 while the bytes are sent; the promise settles when the server has read the file.
 */
export function uploadFile<T>(path: string, file: File, onProgress: (fraction: number) => void): Promise<T> {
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

export const fileKind = (name: string) => {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf") return { label: "PDF", tone: "bg-red-50 text-red-700 ring-red-200" };
  if (ext === "docx") return { label: "DOC", tone: "bg-blue-50 text-blue-700 ring-blue-200" };
  if (ext === "csv") return { label: "CSV", tone: "bg-emerald-50 text-emerald-700 ring-emerald-200" };
  if (ext === "md" || ext === "markdown") return { label: "MD", tone: "bg-violet-50 text-violet-700 ring-violet-200" };
  return { label: "TXT", tone: "bg-slate-100 text-slate-700 ring-slate-200" };
};
