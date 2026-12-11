import express from "express";
import { z } from "zod";
import { requireUser } from "./auth.js";
import type { Config, Limits } from "./config.js";
import { type DB, now, tx } from "./db.js";
import { HttpError } from "./lib/errors.js";
import { newId } from "./lib/ids.js";
import { rateLimit, userKey } from "./lib/rateLimit.js";
import { queryAll, queryOne, run } from "./lib/sql.js";
import { cleanTitleText, NEW_CHAT_TITLE } from "./lib/title.js";
import { validate } from "./lib/validate.js";
import { parseStoredSources } from "./rag.js";

/**
 * Saved chats: each user has many conversations, each with its own messages. Every query
 * here is scoped by user_id, and another user's conversation answers 404 exactly like a
 * missing one, so ids can't be probed.
 */

/** Newest first; the sidebar shows this many. */
export const MAX_LISTED_CHATS = 200;
export const MAX_CHAT_TITLE = 80;

const chatRowSchema = z.object({ id: z.string(), title: z.string(), created_at: z.string(), updated_at: z.string() });
export interface Chat {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}
const present = (r: z.infer<typeof chatRowSchema>): Chat => ({ id: r.id, title: r.title, createdAt: r.created_at, updatedAt: r.updated_at });

const CHAT_COLUMNS = "id, title, created_at, updated_at";
// Ties (same millisecond) fall back to insertion order, newest first.
const NEWEST_FIRST = "ORDER BY updated_at DESC, rowid DESC";

export const chatNotFound = () => new HttpError(404, "Chat not found.", { code: "chat_not_found" });

/**
 * A timestamp later than every other conversation of this user, so the chat just used is
 * always the newest even when two writes land in the same millisecond.
 */
function nextStamp(db: DB, userId: string): string {
  const latest = queryOne(db, z.object({ t: z.string().nullable() }), "SELECT max(updated_at) AS t FROM conversations WHERE user_id = ?", userId)?.t;
  const stamp = now();
  if (!latest || latest < stamp) return stamp;
  return new Date(Date.parse(latest) + 1).toISOString();
}

export function listChats(db: DB, userId: string): Chat[] {
  return queryAll(db, chatRowSchema, `SELECT ${CHAT_COLUMNS} FROM conversations WHERE user_id = ? ${NEWEST_FIRST} LIMIT ?`, userId, MAX_LISTED_CHATS).map(present);
}

export function getChat(db: DB, userId: string, chatId: string): Chat | undefined {
  const row = queryOne(db, chatRowSchema, `SELECT ${CHAT_COLUMNS} FROM conversations WHERE id = ? AND user_id = ?`, chatId, userId);
  return row ? present(row) : undefined;
}

/** The user's most recently used conversation, if any. */
export function latestChat(db: DB, userId: string): Chat | undefined {
  const row = queryOne(db, chatRowSchema, `SELECT ${CHAT_COLUMNS} FROM conversations WHERE user_id = ? ${NEWEST_FIRST} LIMIT 1`, userId);
  return row ? present(row) : undefined;
}

/** Throws 409 chat_limit when the user already keeps the most conversations one account can have. */
export function assertChatRoom(db: DB, userId: string, limits: Limits) {
  const count = queryOne(db, z.object({ n: z.number() }), "SELECT count(*) AS n FROM conversations WHERE user_id = ?", userId)?.n ?? 0;
  if (count >= limits.maxChatsPerUser) {
    throw new HttpError(409, `You have ${count} saved chats, the most one account can keep. Delete some to start a new one.`, {
      code: "chat_limit",
    });
  }
}

export function createChat(db: DB, userId: string, limits: Limits, title: string = NEW_CHAT_TITLE): Chat {
  return tx(db, () => {
    assertChatRoom(db, userId, limits);
    const id = newId();
    const stamp = nextStamp(db, userId);
    run(db, "INSERT INTO conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)", id, userId, title, stamp, stamp);
    return getChat(db, userId, id)!;
  });
}

export function renameChat(db: DB, userId: string, chatId: string, title: string): Chat {
  // A rename doesn't count as activity: the list stays in the order chats were last used.
  const result = run(db, "UPDATE conversations SET title = ? WHERE id = ? AND user_id = ?", title, chatId, userId);
  if (Number(result.changes) === 0) throw chatNotFound();
  return getChat(db, userId, chatId)!;
}

/** Marks a chat as just used, and names it from `title` while it is still called "New chat". */
export function touchChat(db: DB, userId: string, chatId: string, title?: string) {
  const stamp = nextStamp(db, userId);
  run(
    db,
    "UPDATE conversations SET updated_at = ?, title = CASE WHEN ? IS NOT NULL AND title = ? THEN ? ELSE title END WHERE id = ? AND user_id = ?",
    stamp,
    title ?? null,
    NEW_CHAT_TITLE,
    title ?? null,
    chatId,
    userId,
  );
}

/** Deletes a conversation and every message in it, in one transaction. */
export function deleteChat(db: DB, userId: string, chatId: string): boolean {
  return tx(db, () => {
    if (!getChat(db, userId, chatId)) return false;
    // The foreign key cascades too; deleting explicitly keeps this independent of PRAGMA foreign_keys.
    run(db, "DELETE FROM messages WHERE conversation_id = ? AND user_id = ?", chatId, userId);
    run(db, "DELETE FROM conversations WHERE id = ? AND user_id = ?", chatId, userId);
    return true;
  });
}

/** Each of the user's documents and its current version, to flag answers from an older one. */
export function currentVersions(db: DB, userId: string) {
  return new Map(
    queryAll(db, z.object({ id: z.string(), current_version: z.number() }), "SELECT id, current_version FROM documents WHERE user_id = ?", userId).map(
      (r) => [r.id, r.current_version],
    ),
  );
}

export const messageRowSchema = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  status: z.string().nullable(),
  sources: z.string(),
  created_at: z.string(),
});

export const presentMessage = (row: z.infer<typeof messageRowSchema>, versions: Map<string, number>) => ({
  id: row.id,
  role: row.role,
  content: row.content,
  status: row.status,
  createdAt: row.created_at,
  // Flag sources whose document has been replaced since this answer was written.
  sources: parseStoredSources(row.sources).map((s) => ({
    ...s,
    currentVersion: versions.get(s.documentId) ?? null,
    outdated: (versions.get(s.documentId) ?? s.version) !== s.version,
  })),
});

/** The messages of one of the user's conversations, oldest first, ready for the web. */
export function chatMessages(db: DB, userId: string, chatId: string) {
  const rows = queryAll(
    db,
    messageRowSchema,
    "SELECT id, role, content, status, sources, created_at FROM messages WHERE user_id = ? AND conversation_id = ? ORDER BY created_at, rowid",
    userId,
    chatId,
  );
  const versions = currentVersions(db, userId);
  return rows.map((r) => presentMessage(r, versions));
}

const MINUTE = 60_000;
/** The id is checked below, so a malformed one reads as "not found" rather than as a bad request. */
const anyIdParams = z.object({ id: z.string().max(200) }).strict();
const chatId = (id: string) => {
  const parsed = z.string().uuid().safeParse(id);
  if (!parsed.success) throw chatNotFound();
  return parsed.data;
};
const renameBody = z
  .object({
    title: z
      .string()
      .max(1000)
      .transform(cleanTitleText)
      .pipe(z.string().min(1, "Give the chat a name.").max(MAX_CHAT_TITLE, `Chat names can be up to ${MAX_CHAT_TITLE} characters.`)),
  })
  .strict();

/** Routes under /api: list, start, rename, delete and read saved chats. Asking is POST /chat. */
export function chatRoutes({ db, config }: { db: DB; config: Config }) {
  const router = express.Router();
  const changes = rateLimit(db, "chat changes", [
    { name: "chats:user", windowMs: MINUTE, max: config.limits.chatChangesPerMinute, key: userKey },
  ]);

  router.get("/chats", requireUser, (req, res) => {
    validate(req);
    res.json({ chats: listChats(db, req.user!.id) });
  });

  router.post("/chats", requireUser, changes, (req, res) => {
    validate(req);
    res.status(201).json({ chat: createChat(db, req.user!.id, config.limits) });
  });

  router.patch("/chats/:id", requireUser, changes, (req, res) => {
    const { params, body } = validate(req, { params: anyIdParams, body: renameBody });
    res.json({ chat: renameChat(db, req.user!.id, chatId(params.id), body.title) });
  });

  router.delete("/chats/:id", requireUser, changes, (req, res) => {
    const { params } = validate(req, { params: anyIdParams });
    if (!deleteChat(db, req.user!.id, chatId(params.id))) throw chatNotFound();
    res.json({ ok: true });
  });

  router.get("/chats/:id/messages", requireUser, (req, res) => {
    const { params } = validate(req, { params: anyIdParams });
    const userId = req.user!.id;
    const id = chatId(params.id);
    if (!getChat(db, userId, id)) throw chatNotFound();
    res.json({ messages: chatMessages(db, userId, id) });
  });

  return router;
}
