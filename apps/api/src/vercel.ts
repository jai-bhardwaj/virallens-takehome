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
 * - after each request that changes data, the file is uploaded with ifMatch on
 *   the ETag it was loaded from, so a write never silently overwrites a newer one;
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
import { VoyageEmbedder } from "./embeddings.js";
import { ClaudeModel } from "./model.js";

const BLOB_PATH = "ask-your-docs/app.db";
const config = { ...loadConfig(), dataDir: path.join("/tmp", "ask-your-docs") };
const model = config.anthropicApiKey ? new ClaudeModel(config.anthropicApiKey, config.anthropicModel, config.anthropicEffort) : undefined;
const embedder = config.voyageApiKey ? new VoyageEmbedder(config.voyageApiKey, config.voyageModel) : undefined;
const snapshots = !!process.env.BLOB_READ_WRITE_TOKEN;
if (!snapshots) console.warn("BLOB_READ_WRITE_TOKEN is not set: data lives only in this instance's /tmp and will be lost.");

let state: { app: Express; db: DB; etag: string | null } | undefined;
let queue: Promise<void> = Promise.resolve();

function open(etag: string | null) {
  state?.db.close();
  const db = openDb(config.dataDir);
  state = { db, etag, app: createApp({ db, config, model, embedder }) };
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

async function save() {
  if (!snapshots || !state) return;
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
  } catch (err) {
    if (err instanceof BlobPreconditionFailedError) {
      console.error("Another instance saved first; this change was dropped. Reloading.");
      state.etag = "stale";
      return;
    }
    throw err;
  }
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  await sync();
  const finished = new Promise<void>((resolve) => {
    res.on("finish", resolve);
    res.on("close", resolve);
  });
  state!.app(req as never, res as never);
  await finished;
  const mutating = req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS";
  if (mutating && res.statusCode < 400) await save();
}

export default function handler(req: IncomingMessage, res: ServerResponse) {
  const run = queue.then(() => handle(req, res));
  queue = run.catch((err) => {
    console.error("Request failed:", err);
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
