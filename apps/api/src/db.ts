import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { newId } from "./lib/ids.js";
import { chatTitle, NEW_CHAT_TITLE } from "./lib/title.js";

export type DB = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- expires_at is the absolute end (SESSION_DAYS after sign-in); last_seen_at drives
-- the idle timeout (SESSION_IDLE_HOURS). Only a hash of the token is stored.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT 0,
  last_seen_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id, created_at);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  current_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, name_key)
);

-- One row per uploaded version. Only the current version keeps chunks;
-- older versions keep metadata only (filename, date, hash) so the UI can
-- show history without the old text ever being searchable again.
CREATE TABLE IF NOT EXISTS document_versions (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  page_count INTEGER NOT NULL,
  char_count INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL,
  warnings TEXT NOT NULL DEFAULT '[]',
  summary TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (document_id, version)
);
CREATE INDEX IF NOT EXISTS document_versions_user ON document_versions(user_id, document_id);

CREATE TABLE IF NOT EXISTS chunks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  ordinal INTEGER NOT NULL,
  page_start INTEGER NOT NULL,
  page_end INTEGER NOT NULL,
  text TEXT NOT NULL,
  embedding BLOB,
  -- "document name · section heading", indexed for search and embeddings with the text
  -- (CONTEXT_HEADERS). Never quoted: quotes are checked against text alone.
  context TEXT
);
CREATE INDEX IF NOT EXISTS chunks_user ON chunks(user_id, document_id);
-- Replacing or deleting a document (and the foreign key cascade from documents)
-- finds its chunks by document_id alone; without this every delete scans all chunks.
CREATE INDEX IF NOT EXISTS chunks_document ON chunks(document_id, version);

CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
  text,
  chunk_id UNINDEXED,
  user_id UNINDEXED,
  tokenize = 'porter unicode61'
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  status TEXT,
  sources TEXT NOT NULL DEFAULT '[]',
  doc_ids TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_user ON messages(user_id, created_at);

-- Saved chats. Each message belongs to one (messages.conversation_id, added in
-- migrateConversations so older database files get it too). Deleting a conversation
-- deletes its messages; deleting the user deletes both.
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS conversations_user ON conversations(user_id, updated_at);

-- Finds "this user already uploaded this exact file" without reading every version.
CREATE INDEX IF NOT EXISTS document_versions_hash ON document_versions(user_id, sha256);

-- Fixed-window request counters for rate limits ("chat:user:<id>", "signup:ip:<ip>").
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);

-- Failed sign-ins per account ("acct:<email>") and per IP ("ip:<ip>"), for lockouts.
CREATE TABLE IF NOT EXISTS login_failures (
  key TEXT PRIMARY KEY,
  failures INTEGER NOT NULL,
  last_failure_at INTEGER NOT NULL,
  locked_until INTEGER NOT NULL
);

-- Questions asked per user per UTC day, for the daily cap. Kept apart from
-- messages so clearing the chat doesn't reset the count.
CREATE TABLE IF NOT EXISTS daily_usage (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  questions INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
);

-- AI credits per user for the current period ("2026-12" or "2026-12-10").
-- A question holds (reserves) credits before the model call and gives back what
-- it didn't use after. The CHECK makes a negative balance impossible even if a
-- code path forgot the guard in its UPDATE.
CREATE TABLE IF NOT EXISTS credits (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  period TEXT NOT NULL,
  balance INTEGER NOT NULL CHECK (balance >= 0),
  -- Set by an admin (npm run credits); NULL means CREDITS_PER_PERIOD.
  allowance_override INTEGER CHECK (allowance_override IS NULL OR allowance_override >= 0),
  spent_tokens INTEGER NOT NULL DEFAULT 0
);

-- Flat folders (no nesting). A document is in at most one folder; documents.folder_id
-- is NULL for "Unfiled". Deleting a folder sets its documents back to NULL, never deletes them.
CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  color TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, name_key)
);
`;

/**
 * Session columns added after the first release; CREATE TABLE IF NOT EXISTS doesn't add them
 * to an existing file. Runs before SCHEMA because the schema's sessions index uses them.
 */
function migrateSessions(db: DatabaseSync) {
  const cols = new Set(
    (db.prepare("PRAGMA table_info(sessions)").all() as { name: string }[]).map((c) => c.name),
  );
  const nowMs = Date.now();
  for (const col of ["created_at", "last_seen_at"]) {
    if (!cols.has(col)) {
      db.exec(`ALTER TABLE sessions ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`);
      // Sessions from before the idle timeout start their idle clock now instead of ending at once.
      db.prepare(`UPDATE sessions SET ${col} = ?`).run(nowMs);
    }
  }
  db.exec("CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id, created_at)");
}

/**
 * documents.folder_id, added with folders. Runs after SCHEMA so the folders table exists.
 * ADD COLUMN keeps databases made by older builds (the hosted demo's Blob copy) working.
 */
function migrateFolders(db: DB) {
  const columns = db.prepare("PRAGMA table_info(documents)").all() as { name: string }[];
  if (!columns.some((c) => c.name === "folder_id")) {
    db.exec("ALTER TABLE documents ADD COLUMN folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL");
  }
  db.exec("CREATE INDEX IF NOT EXISTS documents_folder ON documents(user_id, folder_id)");
  const chunkColumns = db.prepare("PRAGMA table_info(chunks)").all() as { name: string }[];
  if (!chunkColumns.some((c) => c.name === "context")) db.exec("ALTER TABLE chunks ADD COLUMN context TEXT");
}

/**
 * messages.conversation_id, added with saved chats. Runs after SCHEMA so the conversations
 * table exists, and on every open, so a database copy made by an older build (the hosted
 * demo's Blob copy) is brought up to date when it is loaded.
 *
 * Backfill: before saved chats each user had one running thread. Those messages become one
 * conversation per user, titled from the user's first question, so no history is lost.
 */
function migrateConversations(db: DB) {
  const columns = db.prepare("PRAGMA table_info(messages)").all() as { name: string }[];
  if (!columns.some((c) => c.name === "conversation_id")) {
    db.exec("ALTER TABLE messages ADD COLUMN conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE");
  }
  db.exec("CREATE INDEX IF NOT EXISTS messages_conversation ON messages(conversation_id, created_at)");
  const users = db
    .prepare(
      "SELECT DISTINCT m.user_id AS user_id FROM messages m JOIN users u ON u.id = m.user_id WHERE m.conversation_id IS NULL",
    )
    .all() as { user_id: string }[];
  if (users.length === 0) return;
  tx(db, () => {
    for (const { user_id: userId } of users) {
      const span = db
        .prepare("SELECT min(created_at) AS first, max(created_at) AS last FROM messages WHERE user_id = ? AND conversation_id IS NULL")
        .get(userId) as { first: string; last: string };
      const question = db
        .prepare(
          "SELECT content FROM messages WHERE user_id = ? AND conversation_id IS NULL AND role = 'user' ORDER BY created_at, rowid LIMIT 1",
        )
        .get(userId) as { content: string } | undefined;
      const id = newId();
      db.prepare("INSERT INTO conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(
        id,
        userId,
        question ? chatTitle(question.content) : NEW_CHAT_TITLE,
        span.first,
        span.last,
      );
      db.prepare("UPDATE messages SET conversation_id = ? WHERE user_id = ? AND conversation_id IS NULL").run(id, userId);
    }
  });
}

/**
 * FTS5 normally deletes by adding "deleted" markers and leaves the old words in its index
 * pages until segments happen to merge, so a deleted document's words stayed in the file
 * (and in the hosted demo's Blob copy). FTS5's secure-delete option removes them from the
 * index at delete time. The option is stored in the table, so it is set once per file; the
 * first time, an 'optimize' merges the index into one segment, which drops leftovers from
 * deletes made before the option was on. PRAGMA secure_delete then zeroes the freed pages.
 */
function secureFtsDeletes(db: DB) {
  const row = db.prepare("SELECT v FROM chunks_fts_config WHERE k = 'secure-delete'").get() as { v: unknown } | undefined;
  if (Number(row?.v) === 1) return;
  db.exec("INSERT INTO chunks_fts(chunks_fts, rank) VALUES('secure-delete', 1)");
  db.exec("INSERT INTO chunks_fts(chunks_fts) VALUES('optimize')");
}

export function openDb(dataDir: string | ":memory:"): DB {
  let file = ":memory:";
  if (dataDir !== ":memory:") {
    fs.mkdirSync(dataDir, { recursive: true });
    file = path.join(dataDir, "app.db");
  }
  const db = new DatabaseSync(file);
  // Deleted rows are overwritten with zeros instead of lingering in free pages.
  db.exec("PRAGMA secure_delete = ON;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA journal_mode = DELETE;");
  // An existing database may predate newer columns: add them before the schema's indexes use them.
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sessions'").get()) migrateSessions(db);
  db.exec(SCHEMA);
  migrateFolders(db);
  migrateConversations(db);
  secureFtsDeletes(db);
  return db;
}

export function tx<T>(db: DB, fn: () => T): T {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export const now = () => new Date().toISOString();
