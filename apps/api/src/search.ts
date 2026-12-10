import { z } from "zod";
import type { DB } from "./db.js";
import { queryAll } from "./lib/sql.js";

const STOPWORDS = new Set(
  ("a an and are as at be but by can could do does did for from has have how i if in into is it its me my of on or " +
    "our should so than that the their them then there these they this those to was we were what when where which " +
    "who whom why will with would you your about tell please document documents doc file says say").split(" "),
);

/** Turns a free-text question into a safe FTS5 query: quoted terms joined with OR. */
export function toFtsQuery(question: string): string | undefined {
  const terms = (question.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    (t) => !STOPWORDS.has(t) && (t.length > 1 || /\d/.test(t)),
  );
  const unique = [...new Set(terms)].slice(0, 32);
  if (unique.length === 0) return undefined;
  return unique.map((t) => `"${t}"`).join(" OR ");
}

export interface Hit {
  chunkId: string;
  score: number;
}

const ftsRowSchema = z.object({ chunkId: z.string(), score: z.number() });
const embeddingRowSchema = z.object({ chunkId: z.string(), embedding: z.instanceof(Uint8Array) });

function docFilter(documentIds: string[] | undefined): { sql: string; params: string[] } {
  if (!documentIds || documentIds.length === 0) return { sql: "", params: [] };
  return { sql: ` AND c.document_id IN (${documentIds.map(() => "?").join(",")})`, params: documentIds };
}

/**
 * Keyword search (BM25 via SQLite FTS5). Always scoped by user id, and only
 * chunks of a document's current version can match.
 */
export function keywordSearch(db: DB, userId: string, question: string, documentIds?: string[], limit = 30): Hit[] {
  const q = toFtsQuery(question);
  if (!q) return [];
  const f = docFilter(documentIds);
  const rows = queryAll(
    db,
    ftsRowSchema,
    `SELECT c.id AS chunkId, bm25(chunks_fts) AS score
     FROM chunks_fts
     JOIN chunks c ON c.id = chunks_fts.chunk_id
     JOIN documents d ON d.id = c.document_id
     WHERE chunks_fts MATCH ? AND chunks_fts.user_id = ? AND c.user_id = ? AND c.version = d.current_version${f.sql}
     ORDER BY score LIMIT ?`,
    q,
    userId,
    userId,
    ...f.params,
    limit,
  );
  // bm25() is "lower is better"; flip it so higher is better everywhere.
  return rows.map((r) => ({ chunkId: r.chunkId, score: -r.score }));
}

export function toBlob(v: Float32Array): Uint8Array {
  return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
}

export function fromBlob(b: Uint8Array): Float32Array {
  const copy = new Uint8Array(b);
  return new Float32Array(copy.buffer, 0, copy.byteLength / 4);
}

function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** Semantic search over stored embeddings. Linear scan: fine for one person's documents in v1. */
export function vectorSearch(db: DB, userId: string, query: Float32Array, documentIds?: string[], limit = 30): Hit[] {
  const f = docFilter(documentIds);
  const rows = queryAll(
    db,
    embeddingRowSchema,
    `SELECT c.id AS chunkId, c.embedding AS embedding FROM chunks c
     JOIN documents d ON d.id = c.document_id
     WHERE c.user_id = ? AND c.embedding IS NOT NULL AND c.version = d.current_version${f.sql}`,
    userId,
    ...f.params,
  );
  return rows
    .map((r) => ({ chunkId: r.chunkId, score: cosine(query, fromBlob(r.embedding)) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/** Reciprocal rank fusion: merges ranked lists without needing comparable scores. */
export function fuse(lists: Hit[][], k = 60): Hit[] {
  const scores = new Map<string, number>();
  for (const list of lists) {
    list.forEach((hit, rank) => scores.set(hit.chunkId, (scores.get(hit.chunkId) ?? 0) + 1 / (k + rank + 1)));
  }
  return [...scores.entries()].map(([chunkId, score]) => ({ chunkId, score })).sort((a, b) => b.score - a.score);
}
