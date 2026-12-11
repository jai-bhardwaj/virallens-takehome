import type { ServerResponse } from "node:http";
import type { DB } from "../db.js";

/**
 * The hosted demo keeps its SQLite file in Vercel Blob and saves it after a write.
 * These flags let a route tell the hosted entry point when to save.
 */
const SAVE_ON_ERROR = Symbol.for("ask-your-docs.saveOnError");
const SAVE_AFTER_REPLY = Symbol.for("ask-your-docs.saveAfterReply");

/** Re-applies a change to a freshly loaded database, for a save after the reply that lost a race. */
export type Redo = (db: DB) => void;
type Flagged = ServerResponse & { [SAVE_ON_ERROR]?: boolean; [SAVE_AFTER_REPLY]?: Redo };

/**
 * A few error responses still change state that must survive, such as a failed
 * sign-in counting toward a lockout. The hosted entry point normally saves the
 * database only after a successful write; this flag asks it to save anyway.
 */
export function markForSave(res: ServerResponse) {
  (res as Flagged)[SAVE_ON_ERROR] = true;
}

export function isMarkedForSave(res: ServerResponse): boolean {
  return (res as Flagged)[SAVE_ON_ERROR] === true;
}

/**
 * A write whose result the browser never reads back, such as signing out: the reply
 * goes out at once and the save runs right after it. Uploading the database file
 * takes most of a second, and holding Sign out for it made the button feel stuck.
 *
 * Because the reply has already said "done", the change can't simply be dropped when
 * another instance saved first: `redo` applies it again to the newer copy, and the host
 * retries the save. It must be safe to run more than once.
 */
export function markSaveAfterReply(res: ServerResponse, redo: Redo) {
  (res as Flagged)[SAVE_AFTER_REPLY] = redo;
}

/** The change to re-apply if this response's after-reply save loses a race. */
export function redoAfterReply(res: ServerResponse): Redo | undefined {
  return (res as Flagged)[SAVE_AFTER_REPLY];
}

export type SaveTiming = "before-reply" | "after-reply" | "none";

/** When the hosted demo saves the database for this response. */
export function saveTiming(res: ServerResponse, method: string): SaveTiming {
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return "none";
  const success = res.statusCode < 400;
  if (success && (res as Flagged)[SAVE_AFTER_REPLY]) return "after-reply";
  return success || isMarkedForSave(res) ? "before-reply" : "none";
}
