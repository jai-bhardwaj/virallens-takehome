import cookieParser from "cookie-parser";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import {
  clearSessionCookie, createSession, destroySession, getDummyHash, hashPassword, insertUser, MAX_PASSWORD_CHARS,
  passwordProblem, requireUser, SESSION_COOKIE, sessionMiddleware, setSessionCookie, userRowSchema, verifyPassword,
} from "./auth.js";
import type { Config } from "./config.js";
import { type DB, now } from "./db.js";
import { deleteDocument, HttpError, ingest, listDocuments } from "./documents.js";
import type { Embedder } from "./embeddings.js";
import type { Reranker } from "./rerank.js";
import { folderRoutes, resolveFolderScope } from "./folders.js";
import { ExtractionError, SUPPORTED_EXTENSIONS } from "./extract/index.js";
import { creditAccount, reserve, settle } from "./lib/credits.js";
import { newId } from "./lib/ids.js";
import { logError } from "./lib/log.js";
import { accountKey, clearFailures, ipLoginKey, lockedFor, recordFailure } from "./lib/loginGuard.js";
import { markForSave } from "./lib/persist.js";
import { ipKey, rateLimit, userKey } from "./lib/rateLimit.js";
import { waitText } from "./lib/errors.js";
import { csrfGuard, securityHeaders } from "./lib/security.js";
import { queryAll, queryOne } from "./lib/sql.js";
import { idParams, validate } from "./lib/validate.js";
import type { AnswerModel, Turn } from "./model.js";
import { answerQuestion, parseStoredSources, type RagResult } from "./rag.js";
import { countQuestion, getUsage } from "./usage.js";

export interface AppDeps {
  db: DB;
  config: Config;
  model?: AnswerModel;
  embedder?: Embedder;
  reranker?: Reranker;
  background?: (task: Promise<unknown>) => void;
}

const email = z.string().trim().toLowerCase().email("Enter a valid email address.").max(254);
/** Sign-up enforces the password rules (length, not common, not the email). */
const signupBody = z
  .object({ email, password: z.string().max(MAX_PASSWORD_CHARS * 4) })
  .strict()
  .superRefine((v, ctx) => {
    const problem = passwordProblem(v.password, v.email);
    if (problem) ctx.addIssue({ code: "custom", path: ["password"], message: problem });
  });
/** Sign-in accepts any password an older account may have, up to a bound on hashing work. */
const loginBody = z.object({ email, password: z.string().min(1, "Enter your password.").max(256) }).strict();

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
    /** Ask only this folder's documents (narrowed further by documentIds when both are sent). */
    folderId: z.string().uuid("That isn't a valid folder id.").nullable().optional(),
  }).strict();
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  app.use(securityHeaders(config));
  app.use(csrfGuard(config));
  app.use(express.json({ limit: `${limits.jsonBodyKb}kb` }));
  app.use(cookieParser());
  app.use(sessionMiddleware(db, config));
  const meOf = (req: Request) => req.user!;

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

  api.get("/health", (req, res) => {
    validate(req);
    res.json({ ok: true });
  });

  api.post("/auth/signup", signupLimiter, async (req, res) => {
    const { body } = validate(req, { body: signupBody });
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
    setSessionCookie(res, createSession(db, userId, config, req.cookies?.[SESSION_COOKIE]), config);
    res.status(201).json({ user: { id: userId, email: body.email } });
  });

  api.post("/auth/login", loginLimiter, async (req, res) => {
    const { body } = validate(req, { body: loginBody });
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
    // A new token on every sign-in; any token the browser already had is ended.
    setSessionCookie(res, createSession(db, user.id, config, req.cookies?.[SESSION_COOKIE]), config);
    res.json({ user: { id: user.id, email: user.email } });
  });

  api.post("/auth/logout", (req, res) => {
    validate(req);
    const token: unknown = req.cookies?.[SESSION_COOKIE];
    if (typeof token === "string") destroySession(db, token);
    clearSessionCookie(res, config);
    res.json({ ok: true });
  });

  api.get("/auth/me", (req, res) => {
    validate(req);
    res.json({
      user: req.user ?? null,
      features: { answers: !!deps.model, semanticSearch: !!deps.embedder, maxUploadMb: config.maxUploadMb, fileTypes: SUPPORTED_EXTENSIONS },
      usage: req.user ? getUsage(db, req.user, config) : null,
    });
  });

  api.get("/usage", requireUser, (req, res) => {
    validate(req);
    res.json({ usage: getUsage(db, meOf(req), config) });
  });

  api.delete("/auth/account", requireUser, (req, res) => {
    validate(req);
    const userId = req.user!.id;
    db.exec("BEGIN");
    try {
      db.prepare("DELETE FROM chunks_fts WHERE user_id = ?").run(userId);
      db.prepare("DELETE FROM chunks WHERE user_id = ?").run(userId);
      // Counters keyed by this user (daily_usage goes with the cascade below).
      db.prepare("DELETE FROM rate_limits WHERE key LIKE '%:user:' || ?").run(userId);
      db.prepare("DELETE FROM login_failures WHERE key = ?").run(accountKey(req.user!.email));
      db.prepare("DELETE FROM users WHERE id = ?").run(userId); // cascades documents, versions, messages, sessions, credits
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    clearSessionCookie(res, config);
    res.json({ ok: true });
  });

  // Folders, document moves and folder suggestions.
  api.use(folderRoutes({ db, config }));

  api.get("/documents", requireUser, (req, res) => {
    validate(req);
    res.json({ documents: listDocuments(db, req.user!.id) });
  });

  const handleUpload = async (req: Request, res: Response, targetDocumentId?: string) => {
    if (!req.file) throw new HttpError(400, "Choose a file to upload.");
    const me = meOf(req);
    // multer decodes header filenames as latin1; restore UTF-8 names like "नीति.pdf". ingest() sanitises the name.
    const originalname = Buffer.from(req.file.originalname, "latin1").toString("utf8");
    const result = await ingest(
      { ...deps, limits, credits: creditAccount(db, me, config.credits), contextHeaders: config.rag.contextHeaders },
      me.id,
      { ...req.file, originalname },
      targetDocumentId,
    );
    const [doc] = listDocuments(db, me.id, result.documentId);
    res.status(result.replaced || result.duplicate ? 200 : 201).json({
      document: doc,
      replaced: result.replaced,
      duplicate: result.duplicate,
      version: result.version,
      usage: getUsage(db, me, config),
    });
  };

  api.post("/documents", requireUser, uploadLimiter, upload.single("file"), (req, res) => {
    validate(req);
    return handleUpload(req, res);
  });
  api.post("/documents/:id/versions", requireUser, uploadLimiter, upload.single("file"), (req, res) => {
    const { params } = validate(req, { params: idParams });
    return handleUpload(req, res, params.id);
  });

  api.delete("/documents/:id", requireUser, (req, res) => {
    const { params } = validate(req, { params: idParams });
    if (!deleteDocument(db, req.user!.id, params.id)) throw new HttpError(404, "Document not found.");
    res.json({ ok: true, usage: getUsage(db, meOf(req), config) });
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
    validate(req);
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
    validate(req);
    db.prepare("DELETE FROM messages WHERE user_id = ?").run(req.user!.id);
    res.json({ ok: true });
  });

  api.post("/chat", requireUser, chatLimiter, async (req, res) => {
    const me = meOf(req);
    const userId = me.id;
    const { body } = validate(req, { body: chatBody });
    // A folder becomes its document ids here, for this user only, before any credit is held.
    const documentIds = body.folderId ? resolveFolderScope(db, userId, body.folderId, body.documentIds) : body.documentIds;
    // Credits are held before anything else is spent on the question, and only when
    // a model is configured. Whatever the model doesn't use is given back below.
    const hold = deps.model ? reserve(db, me, config.credits, config.credits.reservePerQuestion) : undefined;
    let charged = 0;
    let result: RagResult | undefined;
    let userMsgId = "";
    const insert = db.prepare(
      "INSERT INTO messages (id, user_id, role, content, status, sources, doc_ids, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
    try {
      countQuestion(db, userId, limits.questionsPerDay);
      const history: Turn[] = queryAll(
        db,
        turnSchema,
        "SELECT role, content FROM messages WHERE user_id = ? AND (status IS NULL OR status IN ('answered','partial')) ORDER BY created_at DESC, rowid DESC LIMIT 6",
        userId,
      ).reverse();
      userMsgId = newId();
      insert.run(userMsgId, userId, "user", body.question, null, "[]", JSON.stringify(documentIds ?? []), now());

      try {
        result = await answerQuestion({ ...deps, relevance: config.relevance, options: config.rag }, userId, body.question, history, documentIds);
      } catch (err) {
        logError("Answering failed", err);
        result = { status: "error" as const, content: "Something went wrong while answering. Please try again.", sources: [] };
      }
    } finally {
      // Keep what the model call used. No model call (declined, not found, no documents,
      // over the daily cap, an error before the call) means no usage: the whole hold is given back.
      if (hold) charged = settle(db, hold, config.credits, result?.usage);
    }
    const answer = result!;
    const assistantId = newId();
    insert.run(assistantId, userId, "assistant", answer.content, answer.status, JSON.stringify(answer.sources), "[]", now());
    const versions = currentVersions(userId);
    const rows = queryAll(
      db,
      messageRowSchema,
      "SELECT id, role, content, status, sources, created_at FROM messages WHERE id IN (?, ?) ORDER BY rowid",
      userMsgId,
      assistantId,
    );
    res.json({ messages: rows.map((r) => presentMessage(r, versions)), creditsCharged: charged, usage: getUsage(db, me, config) });
  });

  app.use("/api", api);

  app.use((_req, res) => {
    res.status(404).json({ error: "Not found.", code: "not_found" });
  });

  // Errors carry a stable `code` the web app can branch on, and 429s carry Retry-After.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const bodyError = err as { type?: string };
    if (err instanceof z.ZodError) {
      const issue = err.issues[0];
      const code = issue?.code === "too_big" && issue.path[0] === "question" ? "question_too_long" : "invalid_request";
      // `field` names the request field the message is about, so a form can show it under that field.
      const field = typeof issue?.path[0] === "string" ? issue.path[0] : undefined;
      res.status(400).json({ error: issue?.message ?? "Invalid request.", code, ...(field ? { field } : {}) });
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
      // Logged by name and message only: never the request, its body or document text.
      logError("Unhandled error", err);
      res.status(500).json({ error: "Something went wrong. Please try again." });
    }
  });

  return app;
}
