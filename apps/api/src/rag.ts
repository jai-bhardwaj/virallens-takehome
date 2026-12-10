import { z } from "zod";
import type { DB } from "./db.js";
import { queryAll } from "./lib/sql.js";
import type { Embedder } from "./embeddings.js";
import { ModelOutputError, ModelRefusedError, ModelTimeoutError, parseModelAnswer, type AnswerModel, type ModelAnswer, type SourceForModel, type Turn } from "./model.js";
import { fuse, keywordSearch, vectorSearch, type Hit } from "./search.js";

/** Most passages sent to the model for one question. */
export const TOP_K = 8;
/** Most passages from one document while other documents also match, so one long file can't crowd out the rest. */
export const MAX_PER_DOCUMENT = 3;
/** Ranked candidates taken from each search before the caps apply, so there are other documents to pick from. */
export const CANDIDATES = 50;
const MIN_VECTOR_SCORE = 0.35;

const retrievedChunkSchema = z.object({
  chunkId: z.string(),
  documentId: z.string(),
  documentName: z.string(),
  version: z.number(),
  pageStart: z.number(),
  pageEnd: z.number(),
  text: z.string(),
});
export type RetrievedChunk = z.infer<typeof retrievedChunkSchema>;

export const storedSourceSchema = z.object({
  n: z.number(),
  kind: z.enum(["cited", "related"]),
  documentId: z.string(),
  documentName: z.string(),
  version: z.number(),
  pageStart: z.number(),
  pageEnd: z.number(),
  quotes: z.array(z.string()),
  excerpt: z.string(),
});
export type StoredSource = z.infer<typeof storedSourceSchema>;
/** The messages.sources column holds JSON written by this module; parse it on the way back out. */
export const parseStoredSources = (json: string): StoredSource[] => z.array(storedSourceSchema).parse(JSON.parse(json));

export type AnswerStatus = "answered" | "partial" | "not_found" | "unverified" | "no_model" | "no_documents" | "error";

export interface RagResult {
  status: AnswerStatus;
  content: string;
  sources: StoredSource[];
}

export interface RagDeps {
  db: DB;
  model?: AnswerModel;
  embedder?: Embedder;
}

/**
 * Picks up to `total` passages from a ranked list, at most `perDocument` from any
 * one document. Passages in `keep` are always included first and count toward
 * the caps. When every matching document has had its share and slots are still
 * free, the next-best passages of the capped documents fill them, so a question
 * about one document still gets enough of it.
 */
export function selectPassages<T extends { chunkId: string; documentId: string }>(
  ranked: T[],
  keep: T[] = [],
  total = TOP_K,
  perDocument = MAX_PER_DOCUMENT,
): T[] {
  const kept = keep.slice(0, total);
  const picked = new Set(kept.map((c) => c.chunkId));
  const perDoc = new Map<string, number>();
  for (const c of kept) perDoc.set(c.documentId, (perDoc.get(c.documentId) ?? 0) + 1);
  const chosen: T[] = [];
  const overflow: T[] = [];
  for (const c of ranked) {
    if (picked.size >= total) break;
    if (picked.has(c.chunkId)) continue;
    const n = perDoc.get(c.documentId) ?? 0;
    if (n < perDocument) {
      picked.add(c.chunkId);
      perDoc.set(c.documentId, n + 1);
      chosen.push(c);
    } else {
      overflow.push(c);
    }
  }
  for (const c of overflow) {
    if (picked.size >= total) break;
    picked.add(c.chunkId);
    chosen.push(c);
  }
  const rank = new Map(ranked.map((c, i) => [c.chunkId, i]));
  chosen.sort((a, b) => rank.get(a.chunkId)! - rank.get(b.chunkId)!);
  return [...kept, ...chosen];
}

/** Hybrid search, scoped to the user (and to documentIds when given), then capped per document and in total. */
export async function retrieve(deps: RagDeps, userId: string, query: string, documentIds?: string[]): Promise<RetrievedChunk[]> {
  const lists: Hit[][] = [keywordSearch(deps.db, userId, query, documentIds, CANDIDATES)];
  if (deps.embedder) {
    try {
      const [q] = await deps.embedder.embed([query], "query");
      lists.push(vectorSearch(deps.db, userId, q, documentIds, CANDIDATES).filter((h) => h.score >= MIN_VECTOR_SCORE));
    } catch (err) {
      console.warn("Query embedding failed; using keyword search only.", (err as Error).message);
    }
  }
  const ranked = fuse(lists);
  if (ranked.length === 0) return [];
  const rows = queryAll(
    deps.db,
    retrievedChunkSchema,
    `SELECT c.id AS chunkId, c.document_id AS documentId, d.name AS documentName, c.version AS version,
            c.page_start AS pageStart, c.page_end AS pageEnd, c.text AS text
     FROM chunks c JOIN documents d ON d.id = c.document_id
     WHERE c.user_id = ? AND d.user_id = ? AND c.id IN (${ranked.map(() => "?").join(",")})`,
    userId,
    userId,
    ...ranked.map((h) => h.chunkId),
  );
  const byId = new Map(rows.map((r) => [r.chunkId, r]));
  return selectPassages(ranked.map((h) => byId.get(h.chunkId)).filter((r): r is RetrievedChunk => !!r));
}

/** Lowercases and flattens whitespace, quotes and table pipes so a faithful quote still matches. */
export function normalizeForMatch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/[\s|]+/g, " ")
    .trim();
}

const pagesLabel = (c: { pageStart: number; pageEnd: number }) =>
  c.pageStart === c.pageEnd ? `${c.pageStart}` : `${c.pageStart}-${c.pageEnd}`;

const excerpt = (text: string, max = 700) => (text.length > max ? `${text.slice(0, max)}…` : text);

function related(chunks: RetrievedChunk[], count: number): StoredSource[] {
  return chunks.slice(0, count).map((c, i) => ({
    n: i + 1,
    kind: "related",
    documentId: c.documentId,
    documentName: c.documentName,
    version: c.version,
    pageStart: c.pageStart,
    pageEnd: c.pageEnd,
    quotes: [],
    excerpt: excerpt(c.text),
  }));
}

/**
 * The core safety check. The model must back every claim with a quote copied
 * from a source. We keep only citations whose quote really appears in that
 * source, renumber them [1], [2]… in order of use, and strip any marker that
 * points at a source with no verified quote. No verified quote, no answer.
 */
export function verifyAnswer(modelAnswer: ModelAnswer, labelled: Map<string, RetrievedChunk>): {
  content: string;
  sources: StoredSource[];
  verified: boolean;
} {
  const quotesByLabel = new Map<string, string[]>();
  for (const c of modelAnswer.citations) {
    const label = String(c.source ?? "").trim().replace(/^\[|\]$/g, "").toUpperCase();
    const chunk = labelled.get(label);
    const quote = String(c.quote ?? "").trim();
    if (!chunk || normalizeForMatch(quote).length < 3) continue;
    if (!normalizeForMatch(chunk.text).includes(normalizeForMatch(quote))) continue;
    const list = quotesByLabel.get(label) ?? [];
    if (!list.includes(quote)) list.push(quote);
    quotesByLabel.set(label, list);
  }

  const order: string[] = [];
  const content = modelAnswer.answer
    .replace(/\[(S\d+(?:\s*,\s*S\d+)*)\]/gi, (_m, inner: string) => {
      const kept = inner
        .split(",")
        .map((l) => l.trim().toUpperCase())
        .filter((l) => quotesByLabel.has(l))
        .map((l) => {
          if (!order.includes(l)) order.push(l);
          return `[${order.indexOf(l) + 1}]`;
        });
      return kept.join("");
    })
    .replace(/[ \t]+([.,;:])/g, "$1")
    .trim();

  // Verified quotes whose label the prose forgot to mark still count as sources.
  for (const label of quotesByLabel.keys()) if (!order.includes(label)) order.push(label);

  const sources: StoredSource[] = order.map((label, i) => {
    const c = labelled.get(label)!;
    return {
      n: i + 1,
      kind: "cited",
      documentId: c.documentId,
      documentName: c.documentName,
      version: c.version,
      pageStart: c.pageStart,
      pageEnd: c.pageEnd,
      quotes: quotesByLabel.get(label)!,
      excerpt: excerpt(c.text),
    };
  });
  return { content, sources, verified: sources.length > 0 };
}

export const MESSAGES = {
  noDocuments: "You haven't uploaded any documents yet. Upload a PDF, Word, text or CSV file and ask again.",
  notFound: "I couldn't find this in your documents, so I won't guess.",
  unverified:
    "I couldn't verify an answer to this against your documents, so I'm not showing one. The closest passages are below if you want to check them yourself.",
  noModel:
    "No AI model is configured on this server, so I can't write an answer. These are the passages from your documents that best match your question:",
  refused: "I can't answer this one. The closest passages from your documents are below.",
  timeout:
    "Writing an answer took too long, so I stopped. Please try again in a moment, or ask about fewer documents. The closest passages are below.",
};

export async function answerQuestion(
  deps: RagDeps,
  userId: string,
  question: string,
  history: Turn[],
  documentIds?: string[],
): Promise<RagResult> {
  const hasDocs = deps.db.prepare("SELECT 1 FROM documents WHERE user_id = ? LIMIT 1").get(userId) !== undefined;
  if (!hasDocs) return { status: "no_documents", content: MESSAGES.noDocuments, sources: [] };

  // The question itself ranks first. Short follow-ups ("and for premium?") also
  // search with the previous question, but those hits only fill remaining slots,
  // so a short standalone question isn't pulled toward the previous topic.
  let chunks = await retrieve(deps, userId, question, documentIds);
  const lastUser = [...history].reverse().find((t) => t.role === "user")?.content;
  if (lastUser && question.trim().split(/\s+/).length <= 6 && chunks.length < TOP_K) {
    const extra = await retrieve(deps, userId, `${question}\n${lastUser}`, documentIds);
    chunks = selectPassages(extra, chunks);
  }
  if (chunks.length === 0) return { status: "not_found", content: MESSAGES.notFound, sources: [] };

  if (!deps.model) return { status: "no_model", content: MESSAGES.noModel, sources: related(chunks, 3) };

  const labelled = new Map<string, RetrievedChunk>();
  const sources: SourceForModel[] = chunks.map((c, i) => {
    const label = `S${i + 1}`;
    labelled.set(label, c);
    return { label, documentName: c.documentName, version: c.version, pages: pagesLabel(c), text: c.text };
  });

  let modelAnswer: ModelAnswer;
  try {
    modelAnswer = parseModelAnswer(await deps.model.answer({ question, history, sources }));
  } catch (err) {
    if (err instanceof ModelRefusedError) {
      return { status: "unverified", content: MESSAGES.refused, sources: related(chunks, 3) };
    }
    if (err instanceof ModelTimeoutError) {
      console.warn(err.message);
      return { status: "unverified", content: MESSAGES.timeout, sources: related(chunks, 3) };
    }
    if (err instanceof ModelOutputError) {
      console.warn(err.message);
      return { status: "unverified", content: MESSAGES.unverified, sources: related(chunks, 3) };
    }
    throw err;
  }

  if (modelAnswer.status === "not_found") return { status: "not_found", content: MESSAGES.notFound, sources: [] };

  const verified = verifyAnswer(modelAnswer, labelled);
  if (!verified.verified || !verified.content) {
    return { status: "unverified", content: MESSAGES.unverified, sources: related(chunks, 3) };
  }
  return { status: modelAnswer.status, content: verified.content, sources: verified.sources };
}
