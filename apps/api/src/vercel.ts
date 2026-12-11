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
 * - work that outlives a request (the document overview) makes its model call outside the
 *   queue, then queues its database write, which is applied to the copy current then and saved;
 * - sign-out is answered before its save; if that save, or an overview's, loses a race, the
 *   newer copy is loaded, the change applied again and the save retried;
 * - requests are handled one at a time per instance, so a reload never swaps the
 *   database under a request that is still running (a request counts as running until
 *   the app ends its response, even if the browser has gone away).
 *
 * This is right for a demo with a handful of reviewers, not for production
 * traffic: concurrent writers on different instances can conflict (the losing
 * write is logged and dropped). Production would use Postgres. Local runs and
 * tests don't use this file at all.
 */
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { BlobPreconditionFailedError, del, get, list, put } from "@vercel/blob";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import { waitUntil } from "@vercel/functions";
import type { Express } from "express";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { type DB, openDb } from "./db.js";
import { logError } from "./lib/log.js";
import { type Redo, redoAfterReply, saveTiming } from "./lib/persist.js";
import { VoyageEmbedder } from "./embeddings.js";
import { ClaudeModel } from "./model.js";
import { makeReranker } from "./rerank.js";
import { type UploadStore, UploadTooLarge } from "./uploads.js";

// Production keeps its own database copy. Every preview branch gets a separate copy, so a
// preview with a newer schema can never write over the live site's data.
const branch = (process.env.VERCEL_GIT_COMMIT_REF ?? "local").replace(/[^a-zA-Z0-9._-]/g, "-");
const BLOB_PATH = process.env.DB_BLOB_PATH ?? (process.env.VERCEL_ENV === "production" ? "ask-your-docs/app.db" : `ask-your-docs/preview/${branch}/app.db`);
// HOSTED_DATA_DIR lets tests run two "instances" side by side; on Vercel it is unset.
const config = { ...loadConfig(), dataDir: process.env.HOSTED_DATA_DIR || path.join("/tmp", "ask-your-docs") };
const model = config.anthropicApiKey ? new ClaudeModel(config.anthropicApiKey, config.anthropicModel, config.anthropicEffort, undefined, {
      timeoutMs: config.limits.modelTimeoutSeconds * 1000,
      maxTokens: config.limits.maxAnswerTokens,
      smallModel: config.anthropicSmallModel,
    }) : undefined;
const embedder = config.voyageApiKey ? new VoyageEmbedder(config.voyageApiKey, config.voyageModel, config.limits.embeddingTimeoutSeconds * 1000) : undefined;
const reranker = makeReranker(config);
const snapshots = !!process.env.BLOB_READ_WRITE_TOKEN;
if (!snapshots) console.warn("BLOB_READ_WRITE_TOKEN is not set: data lives only in this instance's /tmp and will be lost.");

/**
 * Direct uploads (see uploads.ts) go to the same private Blob store, under their own folder
 * per environment. Every file also expires on its own after a day, in case the sweep misses it.
 */
const uploads: UploadStore | undefined = snapshots
  ? {
      prefix: process.env.VERCEL_ENV === "production" ? "uploads/production/" : `uploads/preview/${branch}/`,
      issue: (pathname, maxBytes, validUntil) =>
        generateClientTokenFromReadWriteToken({ pathname, maximumSizeInBytes: maxBytes, validUntil, addRandomSuffix: false, allowOverwrite: false, ttlDays: 1 }),
      async read(pathname, maxBytes) {
        const result = await get(pathname, { access: "private", useCache: false });
        if (!result || result.statusCode !== 200) return null;
        if (result.blob.size > maxBytes) throw new UploadTooLarge();
        return Buffer.from(await new Response(result.stream).arrayBuffer());
      },
      remove: (pathname) => del(pathname),
      async listOlderThan(prefix, before) {
        const found: string[] = [];
        let cursor: string | undefined;
        do {
          const page = await list({ prefix, cursor, limit: 1000 });
          for (const b of page.blobs) if (b.uploadedAt.getTime() < before) found.push(b.pathname);
          cursor = page.hasMore ? page.cursor : undefined;
        } while (cursor);
        return found;
      },
    }
  : undefined;

let state: { app: Express; db: DB; etag: string | null } | undefined;
let queue: Promise<void> = Promise.resolve();
const background: Promise<unknown>[] = [];
/** Changes already answered as done (sign-out) that must be re-applied if their save loses a race. */
const redos: Redo[] = [];

function open(etag: string | null) {
  state?.db.close();
  const db = openDb(config.dataDir);
  state = { db, etag, app: createApp({ db, config, model, embedder, reranker, background: (task) => background.push(task), applyLater, uploads }) };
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
      // With no ETag this instance found no copy: create only, so two instances that both
      // start from nothing can't overwrite each other's first save.
      allowOverwrite: !!state.etag,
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
      const redo = redoAfterReply(res);
      if (redo) redos.push(redo);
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

/** Times a change answered before its save is re-applied to a newer copy and saved again. */
const REDO_ATTEMPTS = 3;

/**
 * Saves changes that can't simply be dropped on a lost race: sign-out (already answered as
 * done) and a document overview (a paid model call). On a lost race the newer copy is
 * loaded, the changes applied to it again, and the save retried.
 */
async function saveWithRedo(pending: Redo[]) {
  if (await save()) return;
  if (pending.length === 0) return;
  for (let attempt = 0; attempt < REDO_ATTEMPTS; attempt++) {
    await sync();
    for (const redo of pending) redo(state!.db);
    if (await save()) return;
  }
  logError("A change could not be saved", new Error(`gave up after ${REDO_ATTEMPTS} retries`));
}

const later = new Set<Promise<unknown>>();

/**
 * An overview's model call runs outside the queue, so a slow call (up to MODEL_TIMEOUT_SECONDS)
 * never holds up other people's requests on this instance. Its database write joins the queue
 * when the call is done, and is applied to the copy that is current then.
 */
function applyLater(write: Promise<Redo>) {
  const job = write.then((apply) => {
    queue = queue.then(async () => {
      await sync();
      apply(state!.db);
      await saveWithRedo([apply]);
    }).catch((err) => logError("Saving work that finished after its request failed", err));
    return queue;
  });
  later.add(job);
  void job.finally(() => later.delete(job));
  waitUntil(job);
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  await sync();
  // The request is done when the app ends its response, not when the socket closes: a
  // browser that goes away mid-request (a closed tab during a long answer) must not let the
  // next request reload the database under a handler that is still running.
  const finished = new Promise<void>((resolve) => {
    const end = res.end.bind(res) as (...args: unknown[]) => ServerResponse;
    res.end = ((...args: unknown[]) => {
      const out = end(...args);
      resolve();
      return out;
    }) as ServerResponse["end"];
  });
  const mutating = req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS";
  if (mutating) respondAfterSave(req, res);
  state!.app(req, res);
  await finished;
  if (background.length) {
    await Promise.allSettled(background.splice(0));
    await saveWithRedo(redos.splice(0));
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

/** Resolves once every queued request, and the saves after them, are done. For tests. */
export async function whenIdle() {
  while (later.size) await Promise.allSettled([...later]);
  await queue;
}
