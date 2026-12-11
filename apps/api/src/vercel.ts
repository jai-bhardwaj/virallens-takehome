/**
 * Entry point for the hosted demo on Vercel.
 *
 * Vercel Functions have a read-only filesystem apart from /tmp, and /tmp is
 * per-instance and temporary. To keep the app's single SQLite file across
 * instances and cold starts without adding a database service, the hosted demo
 * keeps a copy of the database file in a private Vercel Blob:
 *
 * - before each request, the instance checks the Blob's ETag (a conditional GET,
 *   no download when nothing changed) and reloads the file if another instance
 *   wrote a newer copy;
 * - a request that changes data gets its response only after the file is uploaded,
 *   with ifMatch on the ETag it was loaded from, so the next request on any
 *   instance sees the change and a write never silently overwrites a newer one;
 * - work that outlives a request (the document summary) is awaited and saved too;
 * - requests are handled one at a time per instance, so a reload never swaps the
 *   database under a request that is still running.
 *
 * This is right for a demo with a handful of reviewers, not for production
 * traffic: concurrent writers on different instances can conflict (the losing
 * write is logged and dropped). Production would use Postgres. Local runs and
 * tests don't use this file at all.
 */
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { BlobPreconditionFailedError, get, put } from "@vercel/blob";
import { waitUntil } from "@vercel/functions";
import type { Express } from "express";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { type DB, openDb } from "./db.js";
import { logError } from "./lib/log.js";
import { saveTiming } from "./lib/persist.js";
import { VoyageEmbedder } from "./embeddings.js";
import { ClaudeModel } from "./model.js";
import { makeReranker } from "./rerank.js";

// Production keeps its own database copy. Every preview branch gets a separate copy, so a
// preview with a newer schema can never write over the live site's data.
const branch = (process.env.VERCEL_GIT_COMMIT_REF ?? "local").replace(/[^a-zA-Z0-9._-]/g, "-");
const BLOB_PATH = process.env.DB_BLOB_PATH ?? (process.env.VERCEL_ENV === "production" ? "ask-your-docs/app.db" : `ask-your-docs/preview/${branch}/app.db`);
const config = { ...loadConfig(), dataDir: path.join("/tmp", "ask-your-docs") };
const model = config.anthropicApiKey ? new ClaudeModel(config.anthropicApiKey, config.anthropicModel, config.anthropicEffort, undefined, {
      timeoutMs: config.limits.modelTimeoutSeconds * 1000,
      maxTokens: config.limits.maxAnswerTokens,
      smallModel: config.anthropicSmallModel,
    }) : undefined;
const embedder = config.voyageApiKey ? new VoyageEmbedder(config.voyageApiKey, config.voyageModel, config.limits.embeddingTimeoutSeconds * 1000) : undefined;
const reranker = makeReranker(config);
const snapshots = !!process.env.BLOB_READ_WRITE_TOKEN;
if (!snapshots) console.warn("BLOB_READ_WRITE_TOKEN is not set: data lives only in this instance's /tmp and will be lost.");

let state: { app: Express; db: DB; etag: string | null } | undefined;
let queue: Promise<void> = Promise.resolve();
const background: Promise<unknown>[] = [];

function open(etag: string | null) {
  state?.db.close();
  const db = openDb(config.dataDir);
  state = { db, etag, app: createApp({ db, config, model, embedder, reranker, background: (task) => background.push(task) }) };
}

/** Loads the newest database copy if the Blob changed since this instance last saw it. */
async function sync() {
  if (!snapshots) {
    if (!state) open(null);
    return;
  }
  const result = await get(BLOB_PATH, { access: "private", useCache: false, ifNoneMatch: state?.etag ?? undefined });
  if (!result) {
    if (!state) {
      fs.rmSync(config.dataDir, { recursive: true, force: true });
      open(null);
    }
    return;
  }
  if (result.statusCode === 304 && state) return;
  if (result.statusCode !== 200) return;
  const bytes = Buffer.from(await new Response(result.stream).arrayBuffer());
  state?.db.close();
  state = undefined;
  fs.rmSync(config.dataDir, { recursive: true, force: true });
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(path.join(config.dataDir, "app.db"), bytes);
  open(result.blob.etag);
}

/** Uploads the database file. Returns false when another instance saved first, so this change was dropped. */
async function save(): Promise<boolean> {
  if (!snapshots || !state) return true;
  const bytes = fs.readFileSync(path.join(config.dataDir, "app.db"));
  try {
    const result = await put(BLOB_PATH, bytes, {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/vnd.sqlite3",
      ...(state.etag ? { ifMatch: state.etag } : {}),
    });
    state.etag = result.etag;
    return true;
  } catch (err) {
    if (!(err instanceof BlobPreconditionFailedError)) logError("Saving the database copy failed", err);
    state.etag = "stale";
    return false;
  }
}

const CONFLICT_BODY = JSON.stringify({ error: "Another change was saved at the same moment. Please try again." });

/**
 * Holds back the end of a successful write's response until the database copy is saved.
 * Without this, the browser's next request can reach another instance before the
 * upload finishes and read the old data.
 */
function respondAfterSave(req: IncomingMessage, res: ServerResponse) {
  const end = res.end.bind(res) as (...args: unknown[]) => ServerResponse;
  const held = (...args: unknown[]) => {
    // Successful writes must be saved before they are answered. A few error answers
    // (a failed sign-in counting toward a lockout) are saved too, best effort: if that
    // save loses a race, the original error still goes out. Sign-out answers at once
    // and saves right after, while the instance is kept alive.
    const timing = saveTiming(res, req.method ?? "GET");
    if (timing === "after-reply") {
      background.push(Promise.resolve());
      return end(...args);
    }
    const success = res.statusCode < 400;
    const saved = timing === "before-reply" ? save() : Promise.resolve(true);
    void saved.then((ok) => {
      if (ok || !success || res.headersSent) return end(...args);
      res.statusCode = 503;
      res.removeHeader("content-length");
      res.setHeader("content-type", "application/json; charset=utf-8");
      return end(CONFLICT_BODY);
    });
    return res;
  };
  res.end = held as ServerResponse["end"];
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  await sync();
  const finished = new Promise<void>((resolve) => {
    res.on("finish", resolve);
    res.on("close", resolve);
  });
  const mutating = req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS";
  if (mutating) respondAfterSave(req, res);
  state!.app(req, res);
  await finished;
  if (background.length) {
    await Promise.allSettled(background.splice(0));
    await save();
  }
}

export default function handler(req: IncomingMessage, res: ServerResponse) {
  const run = queue.then(() => handle(req, res));
  queue = run.catch((err) => {
    logError("Request failed", err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ error: "Something went wrong. Please try again." }));
    }
  });
  // Keep the instance alive until the database copy is saved.
  waitUntil(queue);
  return queue;
}
