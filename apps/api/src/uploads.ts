/**
 * Direct uploads, for hosts that cap request bodies (Vercel Functions accept 4.5 MB).
 *
 * 1. The browser asks POST /uploads for a slot: the server checks the name, size and
 *    quota, and answers a pathname under this user's folder plus a token that lets the
 *    browser put one file of at most the upload limit there, for a few minutes.
 * 2. The browser sends the file straight to private storage with that token.
 * 3. The browser calls POST /documents/from-upload with the pathname. The server reads
 *    the file, ingests it exactly as a normal upload, and deletes the stored file
 *    whether ingesting worked or not, so originals are never kept.
 *
 * Files left behind by a browser that never finished step 3 are deleted by a sweep
 * that runs with each new slot. Locally (no store) the app uses the multipart route.
 */
import express, { type Request, type Response } from "express";
import { z } from "zod";
import type { Config } from "./config.js";
import type { DB } from "./db.js";
import { assertWithinQuota, HttpError } from "./documents.js";
import { checkFileName } from "./extract/index.js";
import { newId } from "./lib/ids.js";
import { logWarn } from "./lib/log.js";
import { sanitizeFilename } from "./lib/filenames.js";
import { queryOne } from "./lib/sql.js";
import { validate } from "./lib/validate.js";

export interface UploadStore {
  /** Folder every upload goes under, ending in "/", such as "uploads/production/". */
  readonly prefix: string;
  /** A token that lets a browser put one file at `pathname`, of at most `maxBytes`, until `validUntil` (ms). */
  issue(pathname: string, maxBytes: number, validUntil: number): Promise<string>;
  /** The file's bytes, or null when there is no such file. Throws when it is larger than `maxBytes`. */
  read(pathname: string, maxBytes: number): Promise<Buffer | null>;
  remove(pathname: string): Promise<void>;
  /** Pathnames under `prefix` uploaded before `before` (ms). */
  listOlderThan(prefix: string, before: number): Promise<string[]>;
}

/** How long a slot's token lets the browser send the file. */
export const SLOT_MINUTES = 10;
/** Files older than this are treated as abandoned and deleted. */
export const ABANDONED_AFTER_MS = 60 * 60_000;

const tooBig = (config: Config) =>
  new HttpError(413, `This file is larger than ${config.maxUploadMb} MB, the most one upload can be. Split it or upload a smaller file.`, {
    code: "file_too_large",
  });

export const fromUploadBody = z
  .object({
    pathname: z.string().min(1).max(300),
    name: z.string().trim().min(1, "The file needs a name.").max(255),
    documentId: z.string().uuid().optional(),
  })
  .strict();

const slotBody = z
  .object({
    name: z.string().trim().min(1, "The file needs a name.").max(255),
    size: z.number().int().positive("This file is empty."),
    documentId: z.string().uuid().optional(),
  })
  .strict();

/** The folder one user's uploads go in. */
export const userFolder = (store: UploadStore, userId: string) => `${store.prefix}${userId}/`;

/** True when `pathname` is a file this user could have been given a slot for. */
export function ownsUpload(store: UploadStore, userId: string, pathname: string): boolean {
  const folder = userFolder(store, userId);
  if (!pathname.startsWith(folder)) return false;
  return /^[0-9a-f-]{36}\.[a-z]{2,4}$/.test(pathname.slice(folder.length));
}

export function uploadSlotRoute(deps: {
  db: DB;
  config: Config;
  store: UploadStore;
  background?: (task: Promise<unknown>) => void;
  limiter: express.RequestHandler;
  requireUser: express.RequestHandler;
}) {
  const { db, config, store } = deps;
  const router = express.Router();
  router.post("/uploads", deps.requireUser, deps.limiter, async (req: Request, res: Response) => {
    const { body } = validate(req, { body: slotBody });
    const userId = req.user!.id;
    const ext = checkFileName(sanitizeFilename(body.name));
    const maxBytes = Math.floor(config.maxUploadMb * 1024 * 1024);
    if (body.size > maxBytes) throw tooBig(config);
    if (body.documentId) {
      const doc = queryOne(db, z.object({ id: z.string() }), "SELECT id FROM documents WHERE id = ? AND user_id = ?", body.documentId, userId);
      if (!doc) throw new HttpError(404, "Document not found.");
    } else {
      // Ingest checks again; this only saves sending a file that can't be kept.
      assertWithinQuota(db, userId, config.limits, true, body.size);
    }
    const sweep = sweepAbandoned(store, Date.now() - ABANDONED_AFTER_MS);
    if (deps.background) deps.background(sweep);
    const pathname = `${userFolder(store, userId)}${newId()}${ext}`;
    const expiresAt = Date.now() + SLOT_MINUTES * 60_000;
    const token = await store.issue(pathname, maxBytes, expiresAt);
    res.status(201).json({ pathname, token, maxBytes, expiresAt: new Date(expiresAt).toISOString() });
  });
  return router;
}

/** Another user's file and a file that doesn't exist answer the same, so pathnames can't be probed. */
export const missingUpload = () =>
  new HttpError(404, "That upload has expired or was already used. Upload the file again.", { code: "upload_missing" });

/** Reads an uploaded file for ingesting. The caller deletes it afterwards. */
export async function readUpload(store: UploadStore, config: Config, userId: string, pathname: string): Promise<Buffer> {
  if (!ownsUpload(store, userId, pathname)) throw missingUpload();
  const maxBytes = Math.floor(config.maxUploadMb * 1024 * 1024);
  let bytes: Buffer | null;
  try {
    bytes = await store.read(pathname, maxBytes);
  } catch (err) {
    if (err instanceof UploadTooLarge) throw tooBig(config);
    throw err;
  }
  if (!bytes) throw missingUpload();
  return bytes;
}

export class UploadTooLarge extends Error {}

async function sweepAbandoned(store: UploadStore, before: number) {
  try {
    const old = await store.listOlderThan(store.prefix, before);
    for (const pathname of old) await store.remove(pathname);
  } catch (err) {
    logWarn("Sweeping abandoned uploads failed; the next upload tries again", err);
  }
}
