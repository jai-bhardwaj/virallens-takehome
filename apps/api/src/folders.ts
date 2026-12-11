import express from "express";
import { z } from "zod";
import { requireUser } from "./auth.js";
import type { Config, Limits } from "./config.js";
import { type DB, now, tx } from "./db.js";
import { MAX_BULK_DOCUMENTS, ownedDocumentIds } from "./documents.js";
import { HttpError } from "./lib/errors.js";
import { newId } from "./lib/ids.js";
import { rateLimit, userKey } from "./lib/rateLimit.js";
import { queryAll, queryOne, run } from "./lib/sql.js";
import { validate } from "./lib/validate.js";

/**
 * Flat folders: a document sits in at most one folder, or in none ("Unfiled").
 * No nesting, so scoping a question or a permission is one lookup, not a tree walk.
 * Every query here is scoped by user_id, and a move checks that both the document
 * and the folder belong to the signed-in user.
 */

/** Muted colours the web app knows how to draw. Stored by name, never as free-form CSS. */
export const FOLDER_COLORS = ["blue", "sage", "tan", "clay", "teal", "ochre", "rose", "stone"] as const;
export type FolderColor = (typeof FOLDER_COLORS)[number];

export const MAX_FOLDER_NAME = 40;
/** Names the sidebar already uses for its own rows. */
const RESERVED = new Set(["all documents", "unfiled"]);

/** Trims, joins runs of spaces and refuses empty, too long or control-character names. */
export function normalizeFolderName(raw: string): string {
  const name = raw.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!name) throw new HttpError(400, "Give the folder a name.", { code: "invalid_folder_name" });
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new HttpError(400, "Folder names can't contain control characters.", { code: "invalid_folder_name" });
  if ([...name].length > MAX_FOLDER_NAME) {
    throw new HttpError(400, `Folder names can be up to ${MAX_FOLDER_NAME} characters.`, { code: "invalid_folder_name" });
  }
  if (RESERVED.has(folderNameKey(name))) {
    throw new HttpError(400, `"${name}" is already a row in the sidebar. Pick another name.`, { code: "invalid_folder_name" });
  }
  return name;
}

/** "Legal", "legal" and "LEGAL " are the same folder name. */
export const folderNameKey = (name: string) => name.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();

const folderRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string(),
  created_at: z.string(),
  document_count: z.number(),
});

export interface Folder {
  id: string;
  name: string;
  color: FolderColor;
  createdAt: string;
  documentCount: number;
}

const asColor = (c: string): FolderColor => (FOLDER_COLORS as readonly string[]).includes(c) ? (c as FolderColor) : "stone";

const present = (r: z.infer<typeof folderRowSchema>): Folder => ({
  id: r.id,
  name: r.name,
  color: asColor(r.color),
  createdAt: r.created_at,
  documentCount: r.document_count,
});

export function listFolders(db: DB, userId: string): { folders: Folder[]; unfiledCount: number } {
  const folders = queryAll(
    db,
    folderRowSchema,
    `SELECT f.id, f.name, f.color, f.created_at,
            (SELECT count(*) FROM documents d WHERE d.user_id = f.user_id AND d.folder_id = f.id) AS document_count
     FROM folders f WHERE f.user_id = ? ORDER BY f.name_key`,
    userId,
  ).map(present);
  const unfiled =
    queryOne(db, z.object({ n: z.number() }), "SELECT count(*) AS n FROM documents WHERE user_id = ? AND folder_id IS NULL", userId)?.n ?? 0;
  return { folders, unfiledCount: unfiled };
}

function getFolder(db: DB, userId: string, folderId: string): Folder | undefined {
  const row = queryOne(
    db,
    folderRowSchema,
    `SELECT f.id, f.name, f.color, f.created_at,
            (SELECT count(*) FROM documents d WHERE d.user_id = f.user_id AND d.folder_id = f.id) AS document_count
     FROM folders f WHERE f.id = ? AND f.user_id = ?`,
    folderId,
    userId,
  );
  return row ? present(row) : undefined;
}

const notFound = () => new HttpError(404, "Folder not found.", { code: "folder_not_found" });

const nameTaken = (name: string) =>
  new HttpError(409, `You already have a folder called "${name}". Pick another name.`, { code: "folder_name_taken" });

function assertNameFree(db: DB, userId: string, name: string, exceptId?: string) {
  const clash = queryOne(
    db,
    z.object({ id: z.string() }),
    "SELECT id FROM folders WHERE user_id = ? AND name_key = ?",
    userId,
    folderNameKey(name),
  );
  if (clash && clash.id !== exceptId) throw nameTaken(name);
}

/** The colour used least so far, so new folders are told apart at a glance. */
function nextColor(db: DB, userId: string): FolderColor {
  const used = queryAll(db, z.object({ color: z.string() }), "SELECT color FROM folders WHERE user_id = ?", userId).map((r) => r.color);
  let best: FolderColor = FOLDER_COLORS[0];
  let fewest = Infinity;
  for (const c of FOLDER_COLORS) {
    const n = used.filter((u) => u === c).length;
    if (n < fewest) {
      best = c;
      fewest = n;
    }
  }
  return best;
}

export function createFolder(db: DB, userId: string, limits: Limits, input: { name: string; color?: FolderColor }): Folder {
  const name = normalizeFolderName(input.name);
  return tx(db, () => {
    const count = queryOne(db, z.object({ n: z.number() }), "SELECT count(*) AS n FROM folders WHERE user_id = ?", userId)?.n ?? 0;
    if (count >= limits.maxFoldersPerUser) {
      throw new HttpError(
        403,
        `You have ${count} folders, the most one account can have. Delete or reuse a folder to make another.`,
        { code: "folder_limit" },
      );
    }
    assertNameFree(db, userId, name);
    const id = newId();
    run(
      db,
      "INSERT INTO folders (id, user_id, name, name_key, color, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      id,
      userId,
      name,
      folderNameKey(name),
      input.color ?? nextColor(db, userId),
      now(),
    );
    return getFolder(db, userId, id)!;
  });
}

export function updateFolder(db: DB, userId: string, folderId: string, input: { name?: string; color?: FolderColor }): Folder {
  const name = input.name === undefined ? undefined : normalizeFolderName(input.name);
  return tx(db, () => {
    const folder = getFolder(db, userId, folderId);
    if (!folder) throw notFound();
    if (name !== undefined) {
      assertNameFree(db, userId, name, folderId);
      run(db, "UPDATE folders SET name = ?, name_key = ? WHERE id = ? AND user_id = ?", name, folderNameKey(name), folderId, userId);
    }
    if (input.color) run(db, "UPDATE folders SET color = ? WHERE id = ? AND user_id = ?", input.color, folderId, userId);
    return getFolder(db, userId, folderId)!;
  });
}

/** Deletes the folder only. Its documents move to Unfiled; nothing else changes. Returns how many moved. */
export function deleteFolder(db: DB, userId: string, folderId: string): number {
  return tx(db, () => {
    if (!getFolder(db, userId, folderId)) throw notFound();
    const moved = run(db, "UPDATE documents SET folder_id = NULL WHERE user_id = ? AND folder_id = ?", userId, folderId).changes;
    run(db, "DELETE FROM folders WHERE id = ? AND user_id = ?", folderId, userId);
    return Number(moved);
  });
}

/** Puts one of the user's documents in one of the user's folders, or in Unfiled when folderId is null. */
export function moveDocument(db: DB, userId: string, documentId: string, folderId: string | null): void {
  tx(db, () => {
    const doc = queryOne(db, z.object({ id: z.string() }), "SELECT id FROM documents WHERE id = ? AND user_id = ?", documentId, userId);
    if (!doc) throw new HttpError(404, "Document not found.");
    if (folderId !== null && !getFolder(db, userId, folderId)) throw notFound();
    run(db, "UPDATE documents SET folder_id = ? WHERE id = ? AND user_id = ?", folderId, documentId, userId);
  });
}

/**
 * Puts several of the user's documents in one of the user's folders (or in Unfiled for null),
 * in one transaction. Ids that aren't the user's are skipped without saying why, so another
 * user's id reads the same as one that doesn't exist. Returns the ids moved.
 */
export function moveDocuments(db: DB, userId: string, documentIds: string[], folderId: string | null): string[] {
  return tx(db, () => {
    if (folderId !== null && !getFolder(db, userId, folderId)) throw notFound();
    const ids = ownedDocumentIds(db, userId, documentIds);
    const update = db.prepare("UPDATE documents SET folder_id = ? WHERE id = ? AND user_id = ?");
    for (const id of ids) update.run(folderId, id, userId);
    return ids;
  });
}

/** Ids of the user's documents in the folder, or undefined when the user has no such folder. */
export function folderDocumentIds(db: DB, userId: string, folderId: string): string[] | undefined {
  if (!getFolder(db, userId, folderId)) return undefined;
  return queryAll(
    db,
    z.object({ id: z.string() }),
    "SELECT id FROM documents WHERE user_id = ? AND folder_id = ?",
    userId,
    folderId,
  ).map((r) => r.id);
}

export interface FolderSuggestion {
  name: "Legal" | "Finance" | "People";
  reason: string;
}

const SUGGESTION_RULES: { name: FolderSuggestion["name"]; words: string[] }[] = [
  { name: "Legal", words: ["contract", "contracts", "agreement", "agreements", "msa", "nda", "addendum", "amendment", "lease", "terms"] },
  { name: "Finance", words: ["invoice", "invoices", "pricing", "price", "budget", "budgets", "quote", "receipt", "expenses", "payment"] },
  { name: "People", words: ["handbook", "policy", "policies", "hr", "onboarding", "benefits", "leave", "employee", "employees"] },
];

const words = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * A cheap, deterministic guess at a folder from the file name, then the start of the text.
 * It is only ever shown as a suggestion the user accepts; nothing is filed automatically.
 */
export function suggestFolder(fileName: string, firstText: string): FolderSuggestion | null {
  const nameWords = words(fileName.replace(/\.[a-z0-9]+$/i, ""));
  for (const rule of SUGGESTION_RULES) {
    const hit = rule.words.find((w) => nameWords.includes(w));
    if (hit) return { name: rule.name, reason: `the file name says "${hit}"` };
  }
  const textWords = words(firstText.slice(0, 2000));
  let best: { name: FolderSuggestion["name"]; hits: number; word: string } | undefined;
  for (const rule of SUGGESTION_RULES) {
    const found = textWords.filter((w) => rule.words.includes(w));
    if (found.length >= 2 && (!best || found.length > best.hits)) best = { name: rule.name, hits: found.length, word: found[0] };
  }
  return best ? { name: best.name, reason: `the text mentions "${best.word}" near the start` } : null;
}

const MINUTE = 60_000;
const colorSchema = z.enum(FOLDER_COLORS);
// Strict, like every other route: an unknown field is a mistake or a probe, and gets 400.
const createBody = z.object({ name: z.string().max(200), color: colorSchema.optional() }).strict();
const updateBody = z
  .object({ name: z.string().max(200).optional(), color: colorSchema.optional() })
  .strict()
  .refine((b) => b.name !== undefined || b.color !== undefined, { message: "Send a new name or colour." });
const moveBody = z.object({ folderId: z.string().uuid().nullable() }).strict();
/**
 * A bulk move or delete names 1 to 100 documents. Each id is a string; one that isn't the
 * caller's (or isn't an id at all) is skipped, never reported, so the list can't probe for others'.
 */
export const documentIdList = z
  .array(z.string().max(200))
  .min(1, "Choose at least one document.")
  .max(MAX_BULK_DOCUMENTS, `Choose up to ${MAX_BULK_DOCUMENTS} documents at a time.`);
const moveManyBody = z.object({ documentIds: documentIdList, folderId: z.string().uuid().nullable() }).strict();
/** The id is checked below, so a malformed one reads as "not found" rather than as a bad request. */
const anyIdParams = z.object({ id: z.string().max(200) }).strict();
const idParam = z.string().uuid();

const param = (id: string, what: "Folder" | "Document") => {
  const parsed = idParam.safeParse(id);
  if (!parsed.success) throw new HttpError(404, `${what} not found.`, what === "Folder" ? { code: "folder_not_found" } : {});
  return parsed.data;
};

/**
 * Scopes a question to a folder: the folder's document ids, resolved on the server for the
 * signed-in user only. When the question also names documents, only those inside the folder
 * are kept. A folder with no documents (or no overlap) is refused, because an empty id list
 * would mean "all documents". Another user's folder, or a missing one, is a 404.
 */
export function resolveFolderScope(db: DB, userId: string, folderId: string, documentIds?: string[]): string[] {
  const ids = folderDocumentIds(db, userId, folderId);
  if (!ids) throw notFound();
  const inFolder = new Set(ids);
  const scoped = documentIds ? documentIds.filter((id) => inFolder.has(id)) : ids;
  if (scoped.length === 0) {
    throw new HttpError(400, "This folder has no documents yet. Move some in, or ask all documents.", { code: "folder_empty" });
  }
  return scoped;
}

/** Routes under /api: folders, moving documents between them and folder suggestions. */
export function folderRoutes({ db, config }: { db: DB; config: Config }) {
  const router = express.Router();
  const changes = rateLimit(db, "folder changes", [
    { name: "folders:user", windowMs: MINUTE, max: config.limits.folderChangesPerMinute, key: userKey },
  ]);
  const summary = (userId: string) => ({ ...listFolders(db, userId), limit: config.limits.maxFoldersPerUser });

  router.get("/folders", requireUser, (req, res) => {
    validate(req);
    res.json(summary(req.user!.id));
  });

  router.post("/folders", requireUser, changes, (req, res) => {
    const { body } = validate(req, { body: createBody });
    const folder = createFolder(db, req.user!.id, config.limits, body);
    res.status(201).json({ folder, ...summary(req.user!.id) });
  });

  router.patch("/folders/:id", requireUser, changes, (req, res) => {
    const { params, body } = validate(req, { params: anyIdParams, body: updateBody });
    const folder = updateFolder(db, req.user!.id, param(params.id, "Folder"), body);
    res.json({ folder, ...summary(req.user!.id) });
  });

  router.delete("/folders/:id", requireUser, changes, (req, res) => {
    const { params } = validate(req, { params: anyIdParams });
    const moved = deleteFolder(db, req.user!.id, param(params.id, "Folder"));
    res.json({ ok: true, movedToUnfiled: moved, ...summary(req.user!.id) });
  });

  router.put("/documents/:id/folder", requireUser, changes, (req, res) => {
    const { params, body } = validate(req, { params: anyIdParams, body: moveBody });
    moveDocument(db, req.user!.id, param(params.id, "Document"), body.folderId);
    res.json({ ok: true, folderId: body.folderId, ...summary(req.user!.id) });
  });

  // Several documents in one call: one folder change against the rate limit, one transaction.
  router.post("/documents/move", requireUser, changes, (req, res) => {
    const { body } = validate(req, { body: moveManyBody });
    const userId = req.user!.id;
    const moved = moveDocuments(db, userId, body.documentIds, body.folderId);
    const skipped = new Set(body.documentIds).size - moved.length;
    res.json({ ok: true, moved, skipped, folderId: body.folderId, ...summary(userId) });
  });

  router.get("/documents/:id/folder-suggestion", requireUser, (req, res) => {
    const { params } = validate(req, { params: anyIdParams });
    const userId = req.user!.id;
    const documentId = param(params.id, "Document");
    const doc = queryOne(
      db,
      z.object({ name: z.string(), folder_id: z.string().nullable(), current_version: z.number() }),
      "SELECT name, folder_id, current_version FROM documents WHERE id = ? AND user_id = ?",
      documentId,
      userId,
    );
    if (!doc) throw new HttpError(404, "Document not found.");
    if (doc.folder_id) {
      res.json({ suggestion: null });
      return;
    }
    const first = queryOne(
      db,
      z.object({ text: z.string() }),
      "SELECT text FROM chunks WHERE user_id = ? AND document_id = ? AND version = ? ORDER BY ordinal LIMIT 1",
      userId,
      documentId,
      doc.current_version,
    );
    const suggestion = suggestFolder(doc.name, first?.text ?? "");
    if (!suggestion) {
      res.json({ suggestion: null });
      return;
    }
    const existing = queryOne(
      db,
      z.object({ id: z.string(), color: z.string() }),
      "SELECT id, color FROM folders WHERE user_id = ? AND name_key = ?",
      userId,
      folderNameKey(suggestion.name),
    );
    res.json({ suggestion: { ...suggestion, folderId: existing?.id ?? null, color: existing ? asColor(existing.color) : null } });
  });

  return router;
}
