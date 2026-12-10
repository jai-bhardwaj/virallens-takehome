import cookieParser from "cookie-parser";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import {
  clearSessionCookie, createSession, destroySession, getDummyHash, hashPassword, insertUser, requireUser,
  SESSION_COOKIE, sessionMiddleware, setSessionCookie, userRowSchema, verifyPassword,
} from "./auth.js";
import type { Config } from "./config.js";
import { type DB, now } from "./db.js";
import { deleteDocument, HttpError, ingest, listDocuments } from "./documents.js";
import type { Embedder } from "./embeddings.js";
import { ExtractionError, SUPPORTED_EXTENSIONS } from "./extract/index.js";
import { newId } from "./lib/ids.js";
import { rateLimit } from "./lib/rateLimit.js";
import { queryAll, queryOne } from "./lib/sql.js";
import type { AnswerModel, Turn } from "./model.js";
import { answerQuestion, parseStoredSources } from "./rag.js";

export interface AppDeps {
  db: DB;
  config: Config;
  model?: AnswerModel;
  embedder?: Embedder;
  background?: (task: Promise<unknown>) => void;
}

const credentials = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8, "Use at least 8 characters.").max(200),
});

const chatBody = z.object({
  question: z.string().trim().min(1).max(2000),
  documentIds: z.array(z.string().uuid()).max(1000).optional(),
});

export function createApp(deps: AppDeps) {
  const { db, config } = deps;
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());
  app.use(sessionMiddleware(db));
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
  });

  const api = express.Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1 } });
  const authLimiter = rateLimit({ windowMs: 60_000, max: 20, key: (req) => `auth:${req.ip}` });
  const chatLimiter = rateLimit({ windowMs: 60_000, max: 20, key: (req) => `chat:${req.user?.id}` });
  // Uploads are one file per request, so a folder of 100 files is 100 requests. The web
  // client waits out a 429 (Retry-After) and carries on, so this only paces a big batch.
  const uploadLimiter = rateLimit({ windowMs: 60_000, max: 60, key: (req) => `upload:${req.user?.id}` });

  api.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  api.post("/auth/signup", authLimiter, async (req, res) => {
    const body = credentials.parse(req.body);
    const exists = db.prepare("SELECT 1 FROM users WHERE email = ?").get(body.email) !== undefined;
    if (exists) throw new HttpError(409, "An account with this email already exists. Sign in instead.");
    const passwordHash = await hashPassword(body.password);
    let userId: string;
    try {
      userId = insertUser(db, body.email, passwordHash);
    } catch (err) {
      // Another sign-up with the same email won the race while we were hashing.
      if (/UNIQUE constraint failed: users\.email/.test((err as Error).message)) {
        throw new HttpError(409, "An account with this email already exists. Sign in instead.");
      }
      throw err;
    }
    setSessionCookie(res, createSession(db, userId, config.sessionDays), config);
    res.status(201).json({ user: { id: userId, email: body.email } });
  });

  api.post("/auth/login", authLimiter, async (req, res) => {
    const body = credentials.parse(req.body);
    const user = queryOne(db, userRowSchema, "SELECT id, email, password_hash FROM users WHERE email = ?", body.email);
    const ok = await verifyPassword(body.password, user?.password_hash ?? (await getDummyHash()));
    if (!user || !ok) throw new HttpError(401, "Wrong email or password.");
    setSessionCookie(res, createSession(db, user.id, config.sessionDays), config);
    res.json({ user: { id: user.id, email: user.email } });
  });

  api.post("/auth/logout", (req, res) => {
    destroySession(db, req.cookies?.[SESSION_COOKIE]);
    clearSessionCookie(res, config);
    res.json({ ok: true });
  });

  api.get("/auth/me", (req, res) => {
    res.json({
      user: req.user ?? null,
      features: { answers: !!deps.model, semanticSearch: !!deps.embedder, maxUploadMb: config.maxUploadMb, fileTypes: SUPPORTED_EXTENSIONS },
    });
  });

  api.delete("/auth/account", requireUser, (req, res) => {
    const userId = req.user!.id;
    db.exec("BEGIN");
    try {
      db.prepare("DELETE FROM chunks_fts WHERE user_id = ?").run(userId);
      db.prepare("DELETE FROM chunks WHERE user_id = ?").run(userId);
      db.prepare("DELETE FROM users WHERE id = ?").run(userId); // cascades documents, versions, messages, sessions
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    clearSessionCookie(res, config);
    res.json({ ok: true });
  });

  api.get("/documents", requireUser, (req, res) => {
    res.json({ documents: listDocuments(db, req.user!.id) });
  });

  const handleUpload = (targetDocumentId?: string) => async (req: Request, res: Response) => {
    if (!req.file) throw new HttpError(400, "Choose a file to upload.");
    // multer decodes header filenames as latin1; restore UTF-8 names like "नीति.pdf".
    const originalname = Buffer.from(req.file.originalname, "latin1").toString("utf8");
    const result = await ingest(deps, req.user!.id, { ...req.file, originalname }, targetDocumentId);
    const [doc] = listDocuments(db, req.user!.id, result.documentId);
    res.status(result.replaced ? 200 : 201).json({ document: doc, replaced: result.replaced, version: result.version });
  };

  api.post("/documents", requireUser, uploadLimiter, upload.single("file"), handleUpload());
  api.post("/documents/:id/versions", requireUser, uploadLimiter, upload.single("file"), (req, res) =>
    handleUpload(String(req.params.id))(req, res),
  );

  api.delete("/documents/:id", requireUser, (req, res) => {
    if (!deleteDocument(db, req.user!.id, String(req.params.id))) throw new HttpError(404, "Document not found.");
    res.json({ ok: true });
  });

  const currentVersions = (userId: string) =>
    new Map(
      queryAll(
        db,
        z.object({ id: z.string(), current_version: z.number() }),
        "SELECT id, current_version FROM documents WHERE user_id = ?",
        userId,
      ).map((r) => [r.id, r.current_version]),
    );

  const messageRowSchema = z.object({
    id: z.string(),
    role: z.enum(["user", "assistant"]),
    content: z.string(),
    status: z.string().nullable(),
    sources: z.string(),
    created_at: z.string(),
  });
  const turnSchema = z.object({ role: z.enum(["user", "assistant"]), content: z.string() });

  const presentMessage = (row: z.infer<typeof messageRowSchema>, versions: Map<string, number>) => ({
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

  api.get("/chat/messages", requireUser, (req, res) => {
    const rows = queryAll(
      db,
      messageRowSchema,
      "SELECT id, role, content, status, sources, created_at FROM messages WHERE user_id = ? ORDER BY created_at, rowid",
      req.user!.id,
    );
    const versions = currentVersions(req.user!.id);
    res.json({ messages: rows.map((r) => presentMessage(r, versions)) });
  });

  api.delete("/chat/messages", requireUser, (req, res) => {
    db.prepare("DELETE FROM messages WHERE user_id = ?").run(req.user!.id);
    res.json({ ok: true });
  });

  api.post("/chat", requireUser, chatLimiter, async (req, res) => {
    const userId = req.user!.id;
    const body = chatBody.parse(req.body);
    const history: Turn[] = queryAll(
      db,
      turnSchema,
      "SELECT role, content FROM messages WHERE user_id = ? AND (status IS NULL OR status IN ('answered','partial')) ORDER BY created_at DESC, rowid DESC LIMIT 6",
      userId,
    ).reverse();

    const insert = db.prepare(
      "INSERT INTO messages (id, user_id, role, content, status, sources, doc_ids, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
    const userMsgId = newId();
    insert.run(userMsgId, userId, "user", body.question, null, "[]", JSON.stringify(body.documentIds ?? []), now());

    let result;
    try {
      result = await answerQuestion(deps, userId, body.question, history, body.documentIds);
    } catch (err) {
      console.error("Answering failed:", err);
      result = { status: "error" as const, content: "Something went wrong while answering. Please try again.", sources: [] };
    }
    const assistantId = newId();
    insert.run(assistantId, userId, "assistant", result.content, result.status, JSON.stringify(result.sources), "[]", now());
    const versions = currentVersions(userId);
    const rows = queryAll(
      db,
      messageRowSchema,
      "SELECT id, role, content, status, sources, created_at FROM messages WHERE id IN (?, ?) ORDER BY rowid",
      userMsgId,
      assistantId,
    );
    res.json({ messages: rows.map((r) => presentMessage(r, versions)) });
  });

  app.use("/api", api);

  app.use((_req, res) => {
    res.status(404).json({ error: "Not found." });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? "Invalid request." });
    } else if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
    } else if (err instanceof ExtractionError) {
      res.status(422).json({ error: err.message });
    } else if (err instanceof multer.MulterError) {
      res.status(err.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({
        error: err.code === "LIMIT_FILE_SIZE" ? `Files can be up to ${config.maxUploadMb} MB.` : "Upload one file in the 'file' field.",
      });
    } else {
      console.error(err);
      res.status(500).json({ error: "Something went wrong. Please try again." });
    }
  });

  return app;
}
