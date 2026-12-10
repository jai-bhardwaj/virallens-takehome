export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Seconds the server asked us to wait before trying again (Retry-After), if it said. */
    public retryAfter?: number,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData)) headers.set("content-type", "application/json");
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, headers, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check that the API is running.");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, (body as { error?: string }).error ?? `Request failed (${res.status}).`);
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
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.upload.onload = () => onProgress(1);
    xhr.onerror = () => reject(new ApiError(0, "Can't reach the server. Check your connection and try again."));
    xhr.onload = () => {
      let body: { error?: string } = {};
      try {
        body = JSON.parse(xhr.responseText) as { error?: string };
      } catch {
        body = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body as T);
      else {
        const wait = Number(xhr.getResponseHeader("Retry-After"));
        reject(new ApiError(xhr.status, body.error ?? `Upload failed (${xhr.status}).`, Number.isFinite(wait) && wait > 0 ? wait : undefined));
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
