import path from "node:path";
import { z } from "zod";
import { chunkHeadings, chunkPages, contextHeader } from "./chunk.js";
import { type Limits, loadLimits, loadRagOptions } from "./config.js";
import { type DB, now, tx } from "./db.js";
import type { Embedder } from "./embeddings.js";
import { checkFileType, extractText } from "./extract/index.js";
import { noReadableText } from "./extract/types.js";
import { type CreditAccount, type Reservation, settle } from "./lib/credits.js";
import { HttpError } from "./lib/errors.js";
import { sanitizeFilename } from "./lib/filenames.js";
import { newId, sha256 } from "./lib/ids.js";
import { findInstructionLikeText } from "./lib/injection.js";
import { logWarn } from "./lib/log.js";
import { queryAll, queryOne } from "./lib/sql.js";
import type { AnswerModel, TokenUsage } from "./model.js";
import { toBlob } from "./search.js";

export { HttpError } from "./lib/errors.js";

/** "Leave Policy_v2.PDF" and "leave policy v2.pdf" are the same document. */
export function nameKey(filename: string): string {
  const base = path.basename(filename, path.extname(filename));
  return base.toLowerCase().replace(/[\s_\-.]+/g, " ").trim();
}

export interface UploadedFile {
  originalname: string;
  buffer: Buffer;
  mimetype: string;
  size: number;
}

export interface IngestDeps {
  db: DB;
  embedder?: Embedder;
  model?: AnswerModel;
  /** Receives work that outlives the request, so a host can wait for it before it saves or shuts down. */
  background?: (task: Promise<unknown>) => void;
  /**
   * When given, work that outlives the request (the overview) hands its database write here
   * instead of running it on `db`: the host applies it later to whatever database copy is
   * current then (the hosted demo reloads its copy between requests). The write may be run
   * more than once, each time on a freshly loaded copy.
   */
  applyLater?: (write: Promise<LaterWrite>) => void;
  /** Per-user caps. Defaults to the built-in defaults when not given. */
  limits?: Limits;
  /** The uploader's AI credits. The overview is written only when they cover it, and is charged to them. */
  credits?: CreditAccount;
  /** Index each chunk with "document name · section heading" (CONTEXT_HEADERS, on by default). */
  contextHeaders?: boolean;
}

/** The context stored with each chunk and the text that search and embeddings see. */
function indexedTexts(documentName: string, chunks: { text: string }[], withHeaders: boolean) {
  const headings = chunkHeadings(chunks);
  return chunks.map((c, i) => {
    const context = withHeaders ? contextHeader(documentName, headings[i]) : null;
    return { context, indexed: context ? `${context}\n${c.text}` : c.text };
  });
}

const MB = 1024 * 1024;

/** Number of documents and bytes of current files the user holds now. */
export function storageUsed(db: DB, userId: string): { documents: number; bytes: number } {
  const row = queryOne(
    db,
    z.object({ documents: z.number(), bytes: z.number() }),
    `SELECT count(*) AS documents, COALESCE(SUM(v.size_bytes), 0) AS bytes
     FROM documents d LEFT JOIN document_versions v ON v.document_id = d.id AND v.version = d.current_version AND v.user_id = ?
     WHERE d.user_id = ?`,
    userId,
    userId,
  );
  return row ?? { documents: 0, bytes: 0 };
}

/** The user's document whose current version is this exact file, if any. */
function findByHash(db: DB, userId: string, hash: string): DocRow | undefined {
  return queryOne(
    db,
    docRowSchema,
    `SELECT d.id AS id, d.name AS name, d.current_version AS current_version
     FROM document_versions v JOIN documents d ON d.id = v.document_id AND v.version = d.current_version
     WHERE v.user_id = ? AND d.user_id = ? AND v.sha256 = ? LIMIT 1`,
    userId,
    userId,
    hash,
  );
}

/** Throws 403 if adding `addBytes` (and a new document, when `newDocument`) would pass the user's caps. */
export function assertWithinQuota(db: DB, userId: string, limits: Limits, newDocument: boolean, addBytes: number) {
  const used = storageUsed(db, userId);
  if (newDocument && used.documents >= limits.maxDocumentsPerUser) {
    throw new HttpError(
      403,
      `You have ${used.documents} documents, the most one account can hold. Delete some to upload more, or upload a new version of an existing one.`,
      { code: "document_limit" },
    );
  }
  if (used.bytes + addBytes > limits.maxStorageMbPerUser * MB) {
    throw new HttpError(
      403,
      `This file would take you past your ${limits.maxStorageMbPerUser} MB storage limit. Delete some documents to make room.`,
      { code: "storage_quota" },
    );
  }
}

const docRowSchema = z.object({ id: z.string(), name: z.string(), current_version: z.number() });
type DocRow = z.infer<typeof docRowSchema>;
const warningsSchema = z.array(z.string());
const sourceDocIdsSchema = z.array(z.object({ documentId: z.string(), version: z.number().optional() }));

/**
 * Adds a document, or a new version of one. A file with the same name as an
 * existing document becomes its next version (or pass targetDocumentId to
 * replace a document whose file name changed). The previous version's text is
 * deleted in the same transaction, so answers can never come from it again.
 */
export async function ingest(deps: IngestDeps, userId: string, file: UploadedFile, targetDocumentId?: string) {
  const { db } = deps;
  const limits = deps.limits ?? loadLimits({});
  const filename = sanitizeFilename(file.originalname);
  checkFileType(filename, file.buffer);
  const hash = sha256(file.buffer);

  // Early checks give fast, friendly errors before the file is parsed. They are
  // repeated inside the write transaction below, because other requests can
  // change things while this one awaits extraction and embeddings.
  const findTarget = (): DocRow | undefined =>
    targetDocumentId
      ? queryOne(db, docRowSchema, "SELECT id, name, current_version FROM documents WHERE id = ? AND user_id = ?", targetDocumentId, userId)
      : queryOne(db, docRowSchema, "SELECT id, name, current_version FROM documents WHERE user_id = ? AND name_key = ?", userId, nameKey(filename));
  const currentSize = (doc: DocRow) =>
    queryOne(
      db,
      z.object({ size_bytes: z.number() }),
      "SELECT size_bytes FROM document_versions WHERE document_id = ? AND user_id = ? AND version = ?",
      doc.id,
      userId,
      doc.current_version,
    )?.size_bytes ?? 0;
  /**
   * Uploading a file this user already has is a no-op that returns the existing
   * document, so a retried or repeated upload never creates a duplicate. For an
   * explicit replace, only the target's own current file counts as the same.
   */
  const findDuplicate = (target: DocRow | undefined): DocRow | undefined => {
    if (!targetDocumentId) return findByHash(db, userId, hash);
    if (!target) return undefined;
    const current = queryOne(
      db,
      z.object({ sha256: z.string() }),
      "SELECT sha256 FROM document_versions WHERE document_id = ? AND user_id = ? AND version = ?",
      target.id,
      userId,
      target.current_version,
    );
    return current?.sha256 === hash ? target : undefined;
  };
  const checkQuota = (target: DocRow | undefined) =>
    assertWithinQuota(db, userId, limits, !target, file.size - (target ? currentSize(target) : 0));

  const early = findTarget();
  if (targetDocumentId && !early) throw new HttpError(404, "Document not found.");
  const earlyDuplicate = findDuplicate(early);
  if (earlyDuplicate) return { documentId: earlyDuplicate.id, version: earlyDuplicate.current_version, replaced: false, duplicate: true, warnings: [] };
  checkQuota(early);

  const extraction = await extractText(filename, file.buffer, { maxPdfPages: limits.maxPdfPages });
  const chunks = chunkPages(extraction.pages);
  if (chunks.length === 0) throw noReadableText();
  // Pages, slides or sheets: the highest number, since a slide or sheet with no text has no page.
  const pageCount = extraction.pages.reduce((n, p) => Math.max(n, p.page), 0);

  const warnings = [...extraction.warnings];
  const fullText = extraction.pages.map((p) => p.text).join("\n");
  const suspicious = findInstructionLikeText(fullText);
  if (suspicious) {
    warnings.push(
      `This document contains text that reads like instructions to an AI ("${suspicious.slice(0, 120)}"). It is treated as document content and never followed.`,
    );
  }

  const indexed = indexedTexts(filename, chunks, deps.contextHeaders ?? loadRagOptions({}).contextHeaders);
  let embeddings: Float32Array[] | undefined;
  if (deps.embedder) {
    try {
      embeddings = await deps.embedder.embed(indexed.map((x) => x.indexed), "document");
    } catch (err) {
      logWarn("Embedding failed; this document will use keyword search only", err);
      warnings.push("Semantic search is unavailable for this document; keyword search still works.");
    }
  }

  // The overview is a model call, so it is paid from the uploader's credits. Without
  // enough credits the document is stored and searchable, just without an overview.
  let summaryHold: Reservation | undefined;
  if (deps.model && deps.credits) {
    summaryHold = deps.credits.tryReserve(deps.credits.settings.reservePerSummary);
    if (!summaryHold) {
      warnings.push("No \"What's in it\" overview was written because your AI credits for this period are used up. The document is searchable.");
    }
  }
  const giveBack = () => {
    if (summaryHold) deps.credits!.settle(summaryHold);
    summaryHold = undefined;
  };

  const ts = now();
  let result;
  try {
    result = tx(db, () => {
      const existing = findTarget();
      if (targetDocumentId && !existing) throw new HttpError(404, "This document was deleted while the new version was uploading.");
      const duplicate = findDuplicate(existing);
      if (duplicate) return { documentId: duplicate.id, version: duplicate.current_version, replaced: false, duplicate: true };
      checkQuota(existing);
      let documentId: string;
      let version: number;
      if (existing) {
        documentId = existing.id;
        version = existing.current_version + 1;
        deleteChunks(db, userId, documentId);
        db.prepare("UPDATE documents SET name = ?, current_version = ?, updated_at = ? WHERE id = ? AND user_id = ?").run(filename, version, ts, documentId, userId);
        // The old version's summary described old text; drop it with the text.
        db.prepare("UPDATE document_versions SET summary = NULL WHERE document_id = ? AND user_id = ?").run(documentId, userId);
      } else {
        documentId = newId();
        version = 1;
        db.prepare(
          "INSERT INTO documents (id, user_id, name, name_key, current_version, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)",
        ).run(documentId, userId, filename, nameKey(filename), ts, ts);
      }
      db.prepare(
        `INSERT INTO document_versions (id, document_id, user_id, version, filename, mime, size_bytes, sha256, page_count, char_count, chunk_count, warnings, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(newId(), documentId, userId, version, filename, file.mimetype || "application/octet-stream", file.size, hash,
        pageCount, fullText.length, chunks.length, JSON.stringify(warnings), ts);

      const insertChunk = db.prepare(
        "INSERT INTO chunks (id, user_id, document_id, version, ordinal, page_start, page_end, text, embedding, context) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      );
      const insertFts = db.prepare("INSERT INTO chunks_fts (text, chunk_id, user_id) VALUES (?, ?, ?)");
      chunks.forEach((c, i) => {
        const id = newId();
        insertChunk.run(id, userId, documentId, version, c.ordinal, c.pageStart, c.pageEnd, c.text, embeddings ? toBlob(embeddings[i]) : null, indexed[i].context);
        insertFts.run(indexed[i].indexed, id, userId);
      });
      pruneOldVersions(db, userId, documentId, version, limits.maxVersionsPerDocument);
      return { documentId, version, replaced: !!existing, duplicate: false };
    });
  } catch (err) {
    giveBack();
    throw err;
  }
  if (result.duplicate) {
    giveBack();
    return { ...result, warnings: [] };
  }

  if (deps.model && (summaryHold || !deps.credits)) {
    const write = summarize(deps, userId, result.documentId, result.version, filename, fullText, summaryHold);
    if (deps.applyLater) deps.applyLater(write);
    else {
      // Applied as soon as the call is done, whether or not a host listens for background work.
      const task = write.then((apply) => apply(db)).catch((err) => logWarn("Saving the summary failed", err));
      deps.background?.(task);
    }
  }
  return { ...result, warnings };
}

/**
 * Summaries are a nice-to-have, one model call per upload. A batch of 100 uploads
 * would otherwise start up to 100 calls at once and run into the provider's rate
 * limit, so at most a few run at a time and the rest wait their turn.
 */
const MAX_SUMMARIES_AT_ONCE = 3;
let summariesRunning = 0;
const summaryQueue: (() => void)[] = [];

async function withSummarySlot<T>(fn: () => Promise<T>): Promise<T> {
  // A finishing call hands its slot straight to the next waiter, so the count never overshoots.
  if (summariesRunning >= MAX_SUMMARIES_AT_ONCE) await new Promise<void>((resolve) => summaryQueue.push(resolve));
  else summariesRunning += 1;
  try {
    return await fn();
  } finally {
    const next = summaryQueue.shift();
    if (next) next();
    else summariesRunning -= 1;
  }
}

/** A database write prepared by work that outlived its request. */
export type LaterWrite = (db: DB) => void;

/**
 * Writes the overview with a model call, and returns the database write that stores it and
 * settles the credits held for it. The model call never touches the database, so a host can
 * run it outside its request queue and apply the write later (IngestDeps.applyLater).
 */
async function summarize(
  deps: IngestDeps,
  userId: string,
  documentId: string,
  version: number,
  name: string,
  text: string,
  hold?: Reservation,
): Promise<LaterWrite> {
  let usage: TokenUsage | undefined;
  let summary: string | undefined;
  try {
    const result = await withSummarySlot(() => deps.model!.summarize({ documentName: name, text: text.slice(0, 20_000) }));
    usage = result.usage;
    summary = result.text;
  } catch (err) {
    logWarn("Summary failed", err);
  }
  const settings = deps.credits?.settings;
  return (db) => {
    try {
      // Only store it if this version is still current (a newer upload may have landed meanwhile).
      if (summary !== undefined) {
        db.prepare(
          `UPDATE document_versions SET summary = ? WHERE document_id = ? AND user_id = ? AND version = ?
           AND version = (SELECT current_version FROM documents WHERE id = ? AND user_id = ?)`,
        ).run(summary.slice(0, 2000), documentId, userId, version, documentId, userId);
      }
    } finally {
      // Keep what the call used and give back the rest (all of it if the call failed).
      if (hold && settings) settle(db, hold, settings, usage);
    }
  };
}

function deleteChunks(db: DB, userId: string, documentId: string) {
  db.prepare("DELETE FROM chunks_fts WHERE chunk_id IN (SELECT id FROM chunks WHERE document_id = ? AND user_id = ?)").run(documentId, userId);
  db.prepare("DELETE FROM chunks WHERE document_id = ? AND user_id = ?").run(documentId, userId);
}

/**
 * Rebuilds the search index (and, with an embedder, the embeddings) of every current
 * document, or one user's, with or without context headers. For documents uploaded
 * before CONTEXT_HEADERS, or after turning it on or off. One transaction per document;
 * the chunk text, and so every quote check, is unchanged. Returns the documents updated.
 */
export async function reindexDocuments(
  deps: { db: DB; embedder?: Embedder; contextHeaders: boolean },
  userId?: string,
): Promise<{ documents: number; chunks: number; embedded: number }> {
  const { db } = deps;
  const docs = queryAll(
    db,
    z.object({ id: z.string(), user_id: z.string(), name: z.string(), current_version: z.number() }),
    `SELECT id, user_id, name, current_version FROM documents${userId ? " WHERE user_id = ?" : ""} ORDER BY user_id, id`,
    ...(userId ? [userId] : []),
  );
  let chunksDone = 0;
  let embedded = 0;
  for (const doc of docs) {
    const rows = queryAll(
      db,
      z.object({ id: z.string(), text: z.string() }),
      "SELECT id, text FROM chunks WHERE document_id = ? AND user_id = ? AND version = ? ORDER BY ordinal",
      doc.id,
      doc.user_id,
      doc.current_version,
    );
    const indexed = indexedTexts(doc.name, rows, deps.contextHeaders);
    let embeddings: Float32Array[] | undefined;
    if (deps.embedder) {
      try {
        embeddings = await deps.embedder.embed(indexed.map((x) => x.indexed), "document");
      } catch (err) {
        logWarn("Re-embedding failed; keeping this document's old embeddings", err);
      }
    }
    tx(db, () => {
      const setChunk = db.prepare("UPDATE chunks SET context = ? WHERE id = ? AND user_id = ?");
      const setEmbedding = db.prepare("UPDATE chunks SET embedding = ? WHERE id = ? AND user_id = ?");
      const dropFts = db.prepare("DELETE FROM chunks_fts WHERE chunk_id = ? AND user_id = ?");
      const addFts = db.prepare("INSERT INTO chunks_fts (text, chunk_id, user_id) VALUES (?, ?, ?)");
      rows.forEach((r, i) => {
        setChunk.run(indexed[i].context, r.id, doc.user_id);
        if (embeddings) setEmbedding.run(toBlob(embeddings[i]), r.id, doc.user_id);
        dropFts.run(r.id, doc.user_id);
        addFts.run(indexed[i].indexed, r.id, doc.user_id);
      });
    });
    chunksDone += rows.length;
    if (embeddings) embedded += rows.length;
  }
  return { documents: docs.length, chunks: chunksDone, embedded };
}

export const PRUNED_ANSWER =
  "This answer quoted an older version of a document. Only the most recent versions are kept, so it was removed along with that version.";

/**
 * Keeps the newest `keep` versions of a document and deletes the rest, with
 * everything derived from them: their rows (file name, hash, summary), any
 * leftover passages, search rows and embeddings, and chat answers that quoted them.
 * Runs inside the caller's transaction.
 */
function pruneOldVersions(db: DB, userId: string, documentId: string, newest: number, keep: number) {
  const cutoff = newest - keep + 1;
  if (cutoff <= 1) return;
  const pruned = queryAll(
    db,
    z.object({ version: z.number() }),
    "SELECT version FROM document_versions WHERE document_id = ? AND user_id = ? AND version < ?",
    documentId,
    userId,
    cutoff,
  ).map((r) => r.version);
  if (pruned.length === 0) return;
  db.prepare(
    "DELETE FROM chunks_fts WHERE chunk_id IN (SELECT id FROM chunks WHERE document_id = ? AND user_id = ? AND version < ?)",
  ).run(documentId, userId, cutoff);
  db.prepare("DELETE FROM chunks WHERE document_id = ? AND user_id = ? AND version < ?").run(documentId, userId, cutoff);
  db.prepare("DELETE FROM document_versions WHERE document_id = ? AND user_id = ? AND version < ?").run(documentId, userId, cutoff);
  redactAnswers(db, userId, (s) => s.documentId === documentId && s.version !== undefined && s.version < cutoff, PRUNED_ANSWER);
}

/** Replaces every assistant answer of this user that cites a matching source with `note`. */
function redactAnswers(db: DB, userId: string, matches: (s: { documentId: string; version?: number }) => boolean, note: string) {
  const rows = queryAll(
    db,
    z.object({ id: z.string(), sources: z.string() }),
    "SELECT id, sources FROM messages WHERE user_id = ? AND role = 'assistant'",
    userId,
  );
  const redact = db.prepare("UPDATE messages SET content = ?, status = 'deleted', sources = '[]' WHERE id = ? AND user_id = ?");
  for (const row of rows) {
    const sources = sourceDocIdsSchema.parse(JSON.parse(row.sources));
    if (sources.some(matches)) redact.run(note, row.id, userId);
  }
}

export const DELETED_ANSWER =
  "This answer used a document you have since deleted, so it was removed along with the document.";

/**
 * Deletes a document and everything derived from it: every version's text,
 * search index entries and embeddings, its summary, and any chat answer that
 * quoted it. With secure_delete on, SQLite overwrites the freed pages too.
 */
export function deleteDocument(db: DB, userId: string, documentId: string): boolean {
  return deleteDocuments(db, userId, [documentId]).length === 1;
}

/** Most documents one bulk move or delete may name. */
export const MAX_BULK_DOCUMENTS = 100;

/**
 * Which of these ids are the user's own documents, in the order given, each once.
 * Another user's id and an id that doesn't exist are left out alike, so a caller
 * can't tell them apart.
 */
export function ownedDocumentIds(db: DB, userId: string, documentIds: string[]): string[] {
  const unique = [...new Set(documentIds)];
  if (unique.length === 0) return [];
  const found = new Set(
    queryAll(
      db,
      z.object({ id: z.string() }),
      `SELECT id FROM documents WHERE user_id = ? AND id IN (${unique.map(() => "?").join(", ")})`,
      userId,
      ...unique,
    ).map((r) => r.id),
  );
  return unique.filter((id) => found.has(id));
}

/**
 * Deletes several of the user's documents in one transaction, each exactly as
 * deleteDocument does: every version's text, search rows and embeddings, the
 * summaries, and every chat answer that quoted any of them. Ids that aren't the
 * user's are skipped. Returns the ids deleted.
 */
export function deleteDocuments(db: DB, userId: string, documentIds: string[]): string[] {
  return tx(db, () => {
    const ids = ownedDocumentIds(db, userId, documentIds);
    if (ids.length === 0) return [];
    const dropVersions = db.prepare("DELETE FROM document_versions WHERE document_id = ? AND user_id = ?");
    const dropDocument = db.prepare("DELETE FROM documents WHERE id = ? AND user_id = ?");
    for (const id of ids) {
      deleteChunks(db, userId, id);
      dropVersions.run(id, userId);
      dropDocument.run(id, userId);
    }
    const gone = new Set(ids);
    redactAnswers(db, userId, (s) => gone.has(s.documentId), DELETED_ANSWER);
    return ids;
  });
}

/**
 * The user's documents, newest first, or just one when documentId is given.
 * Two queries whatever the count, so the list stays quick with hundreds of documents.
 */
export function listDocuments(db: DB, userId: string, documentId?: string) {
  const one = documentId ? " AND id = ?" : "";
  const docs = queryAll(
    db,
    docRowSchema.extend({ created_at: z.string(), updated_at: z.string(), folder_id: z.string().nullable() }),
    `SELECT id, name, current_version, created_at, updated_at, folder_id FROM documents WHERE user_id = ?${one} ORDER BY updated_at DESC`,
    userId,
    ...(documentId ? [documentId] : []),
  );
  const versionSchema = z.object({
    document_id: z.string(),
    version: z.number(),
    filename: z.string(),
    size_bytes: z.number(),
    page_count: z.number(),
    chunk_count: z.number(),
    warnings: z.string(),
    summary: z.string().nullable(),
    created_at: z.string(),
  });
  const allVersions = queryAll(
    db,
    versionSchema,
    `SELECT document_id, version, filename, size_bytes, page_count, chunk_count, warnings, summary, created_at
     FROM document_versions WHERE user_id = ?${documentId ? " AND document_id = ?" : ""} ORDER BY version DESC`,
    userId,
    ...(documentId ? [documentId] : []),
  );
  const versionsByDoc = new Map<string, z.infer<typeof versionSchema>[]>();
  for (const v of allVersions) versionsByDoc.set(v.document_id, [...(versionsByDoc.get(v.document_id) ?? []), v]);
  return docs.map((d) => {
    const versions = versionsByDoc.get(d.id) ?? [];
    const current = versions.find((v) => v.version === d.current_version);
    return {
      id: d.id,
      name: d.name,
      currentVersion: d.current_version,
      folderId: d.folder_id,
      createdAt: d.created_at,
      updatedAt: d.updated_at,
      pages: current?.page_count ?? 0,
      chunks: current?.chunk_count ?? 0,
      sizeBytes: current?.size_bytes ?? 0,
      warnings: current ? warningsSchema.parse(JSON.parse(current.warnings)) : [],
      summary: current?.summary ?? null,
      history: versions.map((v) => ({ version: v.version, filename: v.filename, uploadedAt: v.created_at })),
    };
  });
}
