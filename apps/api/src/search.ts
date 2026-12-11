import { z } from "zod";
import type { DB } from "./db.js";
import { queryAll } from "./lib/sql.js";

const STOPWORDS = new Set(
  ("a an and are as at be but by can could do does did for from has have how i if in into is it its me my of on or " +
    "our should so than that the their them then there these they this those to was we were what when where which " +
    "who whom why will with would you your about tell please document documents doc file says say " +
    // Hindi question and function words ("is", "of", "how much", "when", "until", "to do").
    "है हैं था थी थे का की के को में से पर और या भी तो ही ने एक यह वह ये वे इस उस क्या कौन कब कहाँ कहां कैसे " +
    "कितना कितनी कितने क्यों तक लिए होगा होगी होंगे करना करें").split(" "),
);

/**
 * A word: letters with their combining marks, or digits. Devanagari vowel signs and viramas
 * are marks, so without them "किराया" (rent) would split into one-letter pieces that are dropped.
 * FTS5 splits the quoted word the same way on its side, so it still matches as a phrase.
 */
const WORD = /[\p{L}\p{M}\p{N}]+/gu;

/** The distinct search terms of a question: words and numbers, minus stopwords, at most 32. */
export function queryTerms(question: string): string[] {
  const terms = (question.toLowerCase().match(WORD) ?? []).filter(
    (t) => !STOPWORDS.has(t) && (t.length > 1 || /\d/.test(t)),
  );
  return [...new Set(terms)].slice(0, 32);
}

/** Turns a free-text question into a safe FTS5 query: quoted terms joined with OR. */
export function toFtsQuery(question: string): string | undefined {
  const unique = queryTerms(question);
  if (unique.length === 0) return undefined;
  return unique.map((t) => `"${t}"`).join(" OR ");
}

/**
 * Words that say what to do with the answer, or where to look, rather than what
 * it is about. They still help search rank passages, but "summarize the
 * termination clause" is about termination, so only that word counts toward relevance.
 */
const REQUEST_WORDS = new Set(
  ("summarize summarise summary summaries explain describe list give show find mention mentions mentioned " +
    "clause clauses section sections paragraph paragraphs page pages part parts detail details info information " +
    "regarding according anything something everything thing things much many also any all just only exactly " +
    "really need want know get use used mean means whole full text written state states stated").split(" "),
);

/** The terms of a question that say what it's about: its search terms minus REQUEST_WORDS. */
export const subjectTerms = (question: string) => queryTerms(question).filter((t) => !REQUEST_WORDS.has(t));

/**
 * How many of the question's subject terms appear in any of the given passages, using
 * the same stemming as search (so "terminate" matches "termination"). This is
 * the keyword side of the relevance check: BM25 scores rank passages but aren't
 * comparable across questions or libraries, while "3 of the 4 words you asked
 * about are in these passages" is.
 */
export function termCoverage(db: DB, userId: string, question: string, chunkIds: string[]): { terms: number; matched: number } {
  const terms = subjectTerms(question);
  if (terms.length === 0 || chunkIds.length === 0) return { terms: terms.length, matched: 0 };
  const stmt = db.prepare(
    `SELECT 1 FROM chunks_fts WHERE chunks_fts MATCH ? AND user_id = ? AND chunk_id IN (${chunkIds.map(() => "?").join(",")}) LIMIT 1`,
  );
  let matched = 0;
  for (const t of terms) if (stmt.get(`"${t}"`, userId, ...chunkIds) !== undefined) matched += 1;
  return { terms: terms.length, matched };
}

/**
 * Whether the words of `phrase`, in order, appear in one of the user's current
 * passages (within the given documents, when scoped). Used to let a question
 * through the off-topic gate when the user's own documents talk about the thing
 * that tripped it.
 */
export function phraseInDocuments(db: DB, userId: string, phrase: string, documentIds?: string[]): boolean {
  const words = (phrase.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 16);
  if (words.length === 0) return false;
  const f = docFilter(documentIds);
  const row = db
    .prepare(
      `SELECT 1 FROM chunks_fts
       JOIN chunks c ON c.id = chunks_fts.chunk_id
       JOIN documents d ON d.id = c.document_id
       WHERE chunks_fts MATCH ? AND chunks_fts.user_id = ? AND c.user_id = ? AND d.user_id = ? AND c.version = d.current_version${f.sql}
       LIMIT 1`,
    )
    .get(`"${words.join(" ")}"`, userId, userId, userId, ...f.params);
  return row !== undefined;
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
