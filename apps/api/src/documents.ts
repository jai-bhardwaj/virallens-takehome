import path from "node:path";
import { z } from "zod";
import { chunkPages } from "./chunk.js";
import { type DB, now, tx } from "./db.js";
import type { Embedder } from "./embeddings.js";
import { extractText } from "./extract/index.js";
import { newId, sha256 } from "./lib/ids.js";
import { findInstructionLikeText } from "./lib/injection.js";
import { queryAll, queryOne } from "./lib/sql.js";
import type { AnswerModel } from "./model.js";
import { toBlob } from "./search.js";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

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
}

const docRowSchema = z.object({ id: z.string(), name: z.string(), current_version: z.number() });
type DocRow = z.infer<typeof docRowSchema>;
const warningsSchema = z.array(z.string());
const sourceDocIdsSchema = z.array(z.object({ documentId: z.string() }));

/**
 * Adds a document, or a new version of one. A file with the same name as an
 * existing document becomes its next version (or pass targetDocumentId to
 * replace a document whose file name changed). The previous version's text is
 * deleted in the same transaction, so answers can never come from it again.
 */
export async function ingest(deps: IngestDeps, userId: string, file: UploadedFile, targetDocumentId?: string) {
  const { db } = deps;
  const filename = path.basename(file.originalname).slice(0, 200) || "untitled";
  const extraction = await extractText(filename, file.buffer);
  const hash = sha256(file.buffer);

  // Early checks give fast, friendly errors. They are repeated inside the write
  // transaction below, because other requests can change things while this one
  // awaits extraction and embeddings.
  const findTarget = (): DocRow | undefined =>
    targetDocumentId
      ? queryOne(db, docRowSchema, "SELECT id, name, current_version FROM documents WHERE id = ? AND user_id = ?", targetDocumentId, userId)
      : queryOne(db, docRowSchema, "SELECT id, name, current_version FROM documents WHERE user_id = ? AND name_key = ?", userId, nameKey(filename));
  const assertNotDuplicate = (doc: DocRow | undefined) => {
    if (!doc) return;
    const current = queryOne(
      db,
      z.object({ sha256: z.string() }),
      "SELECT sha256 FROM document_versions WHERE document_id = ? AND version = ?",
      doc.id,
      doc.current_version,
    );
    if (current?.sha256 === hash) {
      throw new HttpError(409, `This exact file is already the current version of "${doc.name}".`);
    }
  };
  const early = findTarget();
  if (targetDocumentId && !early) throw new HttpError(404, "Document not found.");
  assertNotDuplicate(early);

  const chunks = chunkPages(extraction.pages);
  if (chunks.length === 0) throw new HttpError(422, "No text could be found in this file.");

  const warnings = [...extraction.warnings];
  const fullText = extraction.pages.map((p) => p.text).join("\n");
  const suspicious = findInstructionLikeText(fullText);
  if (suspicious) {
    warnings.push(
      `This document contains text that reads like instructions to an AI ("${suspicious.slice(0, 120)}"). It is treated as document content and never followed.`,
    );
  }

  let embeddings: Float32Array[] | undefined;
  if (deps.embedder) {
    try {
      embeddings = await deps.embedder.embed(chunks.map((c) => c.text), "document");
    } catch (err) {
      console.warn("Embedding failed; this document will use keyword search only.", (err as Error).message);
      warnings.push("Semantic search is unavailable for this document; keyword search still works.");
    }
  }

  const ts = now();
  const result = tx(db, () => {
    const existing = findTarget();
    if (targetDocumentId && !existing) throw new HttpError(404, "This document was deleted while the new version was uploading.");
    assertNotDuplicate(existing);
    let documentId: string;
    let version: number;
    if (existing) {
      documentId = existing.id;
      version = existing.current_version + 1;
      deleteChunks(db, documentId);
      db.prepare("UPDATE documents SET name = ?, current_version = ?, updated_at = ? WHERE id = ?").run(filename, version, ts, documentId);
      // The old version's summary described old text; drop it with the text.
      db.prepare("UPDATE document_versions SET summary = NULL WHERE document_id = ?").run(documentId);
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
      extraction.pages.length, fullText.length, chunks.length, JSON.stringify(warnings), ts);

    const insertChunk = db.prepare(
      "INSERT INTO chunks (id, user_id, document_id, version, ordinal, page_start, page_end, text, embedding) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    const insertFts = db.prepare("INSERT INTO chunks_fts (text, chunk_id, user_id) VALUES (?, ?, ?)");
    chunks.forEach((c, i) => {
      const id = newId();
      insertChunk.run(id, userId, documentId, version, c.ordinal, c.pageStart, c.pageEnd, c.text, embeddings ? toBlob(embeddings[i]) : null);
      insertFts.run(c.text, id, userId);
    });
    return { documentId, version, replaced: !!existing };
  });

  if (deps.model) {
    const task = summarize(deps, result.documentId, result.version, filename, fullText);
    deps.background?.(task);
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

async function summarize(deps: IngestDeps, documentId: string, version: number, name: string, text: string) {
  try {
    const summary = await withSummarySlot(() => deps.model!.summarize({ documentName: name, text: text.slice(0, 20_000) }));
    // Only store it if this version is still current (a newer upload may have landed meanwhile).
    deps.db
      .prepare(
        `UPDATE document_versions SET summary = ? WHERE document_id = ? AND version = ?
         AND version = (SELECT current_version FROM documents WHERE id = ?)`,
      )
      .run(summary.slice(0, 2000), documentId, version, documentId);
  } catch (err) {
    console.warn("Summary failed:", (err as Error).message);
  }
}

function deleteChunks(db: DB, documentId: string) {
  db.prepare("DELETE FROM chunks_fts WHERE chunk_id IN (SELECT id FROM chunks WHERE document_id = ?)").run(documentId);
  db.prepare("DELETE FROM chunks WHERE document_id = ?").run(documentId);
}

export const DELETED_ANSWER =
  "This answer used a document you have since deleted, so it was removed along with the document.";

/**
 * Deletes a document and everything derived from it: every version's text,
 * search index entries and embeddings, its summary, and any chat answer that
 * quoted it. With secure_delete on, SQLite overwrites the freed pages too.
 */
export function deleteDocument(db: DB, userId: string, documentId: string): boolean {
  return tx(db, () => {
    const doc = db.prepare("SELECT id FROM documents WHERE id = ? AND user_id = ?").get(documentId, userId);
    if (!doc) return false;
    deleteChunks(db, documentId);
    db.prepare("DELETE FROM document_versions WHERE document_id = ?").run(documentId);
    db.prepare("DELETE FROM documents WHERE id = ?").run(documentId);
    const rows = queryAll(
      db,
      z.object({ id: z.string(), sources: z.string() }),
      "SELECT id, sources FROM messages WHERE user_id = ? AND role = 'assistant'",
      userId,
    );
    const redact = db.prepare("UPDATE messages SET content = ?, status = 'deleted', sources = '[]' WHERE id = ?");
    for (const row of rows) {
      const sources = sourceDocIdsSchema.parse(JSON.parse(row.sources));
      if (sources.some((s) => s.documentId === documentId)) redact.run(DELETED_ANSWER, row.id);
    }
    return true;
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
    docRowSchema.extend({ created_at: z.string(), updated_at: z.string() }),
    `SELECT id, name, current_version, created_at, updated_at FROM documents WHERE user_id = ?${one} ORDER BY updated_at DESC`,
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
