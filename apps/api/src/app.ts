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
import { folderRoutes } from "./folders.js";
import { ExtractionError, SUPPORTED_EXTENSIONS } from "./extract/index.js";
import { newId } from "./lib/ids.js";
import { accountKey, clearFailures, ipLoginKey, lockedFor, recordFailure } from "./lib/loginGuard.js";
import { markForSave } from "./lib/persist.js";
import { ipKey, rateLimit, userKey } from "./lib/rateLimit.js";
import { waitText } from "./lib/errors.js";
import { queryAll, queryOne } from "./lib/sql.js";
import type { AnswerModel, Turn } from "./model.js";
import { answerQuestion, parseStoredSources } from "./rag.js";
import { countQuestion, getUsage } from "./usage.js";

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

const MINUTE = 60_000;

export function createApp(deps: AppDeps) {
  const { db, config } = deps;
  const { limits } = config;
  const chatBody = z.object({
    question: z
      .string()
      .trim()
      .min(1, "Type a question first.")
      .max(limits.maxQuestionChars, `Questions can be up to ${limits.maxQuestionChars} characters. Shorten it and ask again.`),
    documentIds: z.array(z.string().uuid()).max(1000).optional(),
  });
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  app.use(express.json({ limit: `${limits.jsonBodyKb}kb` }));
  app.use(cookieParser());
  app.use(sessionMiddleware(db));
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
  });

  const api = express.Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: Math.floor(config.maxUploadMb * 1024 * 1024), files: 1, fields: 5, parts: 6, fieldSize: 1024 },
  });
  const signupLimiter = rateLimit(db, "sign-ups from this network", [
    { name: "signup:ip", windowMs: 60 * MINUTE, max: limits.signupPerIpPerHour, key: ipKey },
  ]);
  const loginLimiter = rateLimit(db, "sign-in attempts", [
    { name: "login:ip", windowMs: MINUTE, max: limits.loginPerIpPerMinute, key: ipKey },
  ]);
  const chatLimiter = rateLimit(db, "questions", [
    { name: "chat:user", windowMs: MINUTE, max: limits.questionsPerMinute, key: userKey },
    { name: "chat:ip", windowMs: MINUTE, max: limits.questionsPerIpPerMinute, key: ipKey },
  ]);
  // Uploads are one file per request, so a folder of 100 files is 100 requests. The web
  // client waits out a 429 (Retry-After) and carries on, so this only paces a big batch.
  const uploadLimiter = rateLimit(db, "uploads", [
    { name: "upload:user", windowMs: MINUTE, max: limits.uploadsPerMinute, key: userKey },
    { name: "upload:ip", windowMs: MINUTE, max: limits.uploadsPerIpPerMinute, key: ipKey },
  ]);

  api.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  api.post("/auth/signup", signupLimiter, async (req, res) => {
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

  api.post("/auth/login", loginLimiter, async (req, res) => {
    const body = credentials.parse(req.body);
    const acct = accountKey(body.email);
    const ip = ipLoginKey(req.ip ?? "unknown");
    const lockedMessage = (seconds: number) =>
      new HttpError(429, `Too many failed sign-in attempts. For your security, try again in ${waitText(seconds)}.`, {
        code: "login_locked",
        retryAfterSeconds: seconds,
      });
    // A locked account or IP is refused before the password is checked, even a correct one.
    const locked = lockedFor(db, [acct, ip]);
    if (locked > 0) throw lockedMessage(locked);

    const user = queryOne(db, userRowSchema, "SELECT id, email, password_hash FROM users WHERE email = ?", body.email);
    const ok = await verifyPassword(body.password, user?.password_hash ?? (await getDummyHash()));
    if (!user || !ok) {
      markForSave(res);
      const lockedNow = Math.max(
        recordFailure(db, acct, limits.loginLockoutAfter, limits),
        recordFailure(db, ip, limits.loginIpLockoutAfter, limits),
      );
      if (lockedNow > 0) throw lockedMessage(lockedNow);
      throw new HttpError(401, "Wrong email or password.");
    }
    clearFailures(db, acct);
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
      usage: req.user ? getUsage(db, req.user.id, config) : null,
    });
  });

  api.get("/usage", requireUser, (req, res) => {
    res.json({ usage: getUsage(db, req.user!.id, config) });
  });

  api.delete("/auth/account", requireUser, (req, res) => {
    const userId = req.user!.id;
    db.exec("BEGIN");
    try {
      db.prepare("DELETE FROM chunks_fts WHERE user_id = ?").run(userId);
      db.prepare("DELETE FROM chunks WHERE user_id = ?").run(userId);
      // Counters keyed by this user (daily_usage goes with the cascade below).
      db.prepare("DELETE FROM rate_limits WHERE key LIKE '%:user:' || ?").run(userId);
      db.prepare("DELETE FROM login_failures WHERE key = ?").run(accountKey(req.user!.email));
      db.prepare("DELETE FROM users WHERE id = ?").run(userId); // cascades documents, versions, messages, sessions
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    clearSessionCookie(res, config);
    res.json({ ok: true });
  });

  // Folders, document moves and folder-scoped questions (it must sit before the chat route).
  api.use(folderRoutes({ db, config }));

  api.get("/documents", requireUser, (req, res) => {
    res.json({ documents: listDocuments(db, req.user!.id) });
  });

  const handleUpload = (targetDocumentId?: string) => async (req: Request, res: Response) => {
    if (!req.file) throw new HttpError(400, "Choose a file to upload.");
    // multer decodes header filenames as latin1; restore UTF-8 names like "नीति.pdf".
    const originalname = Buffer.from(req.file.originalname, "latin1").toString("utf8");
    const result = await ingest({ ...deps, limits }, req.user!.id, { ...req.file, originalname }, targetDocumentId);
    const [doc] = listDocuments(db, req.user!.id, result.documentId);
    res.status(result.replaced || result.duplicate ? 200 : 201).json({
      document: doc,
      replaced: result.replaced,
      duplicate: result.duplicate,
      version: result.version,
      usage: getUsage(db, req.user!.id, config),
    });
  };

  api.post("/documents", requireUser, uploadLimiter, upload.single("file"), handleUpload());
  api.post("/documents/:id/versions", requireUser, uploadLimiter, upload.single("file"), (req, res) =>
    handleUpload(String(req.params.id))(req, res),
  );

  api.delete("/documents/:id", requireUser, (req, res) => {
    if (!deleteDocument(db, req.user!.id, String(req.params.id))) throw new HttpError(404, "Document not found.");
    res.json({ ok: true, usage: getUsage(db, req.user!.id, config) });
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
    countQuestion(db, userId, limits.questionsPerDay);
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
    res.json({ messages: rows.map((r) => presentMessage(r, versions)), usage: getUsage(db, userId, config) });
  });

  app.use("/api", api);

  app.use((_req, res) => {
    res.status(404).json({ error: "Not found." });
  });

  // Errors carry a stable `code` the web app can branch on, and 429s carry Retry-After.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const bodyError = err as { type?: string };
    if (err instanceof z.ZodError) {
      const issue = err.issues[0];
      const code = issue?.code === "too_big" && issue.path[0] === "question" ? "question_too_long" : "invalid_request";
      res.status(400).json({ error: issue?.message ?? "Invalid request.", code });
    } else if (err instanceof HttpError) {
      const { code, retryAfterSeconds } = err.opts;
      if (retryAfterSeconds) res.setHeader("Retry-After", String(retryAfterSeconds));
      res.status(err.status).json({ error: err.message, ...(code ? { code } : {}), ...(retryAfterSeconds ? { retryAfterSeconds } : {}) });
    } else if (err instanceof ExtractionError) {
      res.status(422).json({ error: err.message, code: err.code });
    } else if (err instanceof multer.MulterError) {
      const tooBig = err.code === "LIMIT_FILE_SIZE";
      res.status(tooBig ? 413 : 400).json({
        error: tooBig ? `This file is larger than ${config.maxUploadMb} MB, the most one upload can be. Split it or upload a smaller file.` : "Upload one file in the 'file' field.",
        code: tooBig ? "file_too_large" : "invalid_upload",
      });
    } else if (bodyError?.type === "entity.too.large") {
      res.status(413).json({ error: "This request is too large.", code: "body_too_large" });
    } else if (bodyError?.type === "entity.parse.failed") {
      res.status(400).json({ error: "The request body isn't valid JSON.", code: "invalid_request" });
    } else {
      console.error(err);
      res.status(500).json({ error: "Something went wrong. Please try again." });
    }
  });

  return app;
}
