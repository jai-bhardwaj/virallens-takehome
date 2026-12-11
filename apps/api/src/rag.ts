import { z } from "zod";
import { loadRagOptions, type RagOptions, type RelevanceSettings } from "./config.js";
import type { DB } from "./db.js";
import { findInstructionLikeText } from "./lib/injection.js";
import { logWarn } from "./lib/log.js";
import { DECLINE_MESSAGES, overridableByDocuments, screenAll, type DeclineReason } from "./lib/scope.js";
import { queryAll } from "./lib/sql.js";
import type { Embedder } from "./embeddings.js";
import type { Reranker } from "./rerank.js";
import {
  ModelOutputError, ModelRefusedError, ModelTimeoutError, parseModelAnswer,
  type AnswerModel, type ModelAnswer, type SourceForModel, type TokenUsage, type Turn,
} from "./model.js";
import { wrongWorking } from "./lib/arith.js";
import { ungroundedFigures } from "./lib/figures.js";
import { detectFollowUp, ruleRewrite, type FollowUp } from "./followup.js";
import { citedSentences, keepCitedSentences, removeSentences } from "./sentences.js";
import { fuse, keywordSearch, phraseInDocuments, termCoverage, vectorSearch, type Hit } from "./search.js";

/** Most passages sent to the model for one question. */
export const TOP_K = 8;
/** Most passages from one document while other documents also match, so one long file can't crowd out the rest. */
export const MAX_PER_DOCUMENT = 3;
/** Ranked candidates taken from each search before the caps apply, so there are other documents to pick from. */
export const CANDIDATES = 50;
/**
 * A question about all or every item ("a table of all my offer letters") needs one passage
 * from many documents, not the eight best passages. These limits apply to such questions.
 */
/**
 * Retrieval for a question about every document ("a table of all my offer letters"): one
 * passage from each of up to 60 documents, and no more than TOP_K in all when only a few
 * documents match, so a few long files can't fill 60 slots.
 */
export const ALL_ITEMS = { total: 60, perDocument: 1, candidates: 400, fillTo: TOP_K };
const DOC_NOUNS =
  "documents|docs|files|letters|offers|invoices|bills|receipts|contracts|agreements|leases|policies|reports|statements|resumes|cvs|pdfs|records|quotes|quotations|proposals|payslips|slips|certificates|forms|notices|emails|papers|uploads";
/** The singular of each noun above, for "every invoice" and "each contract". */
const DOC_NOUN_ONE = DOC_NOUNS.split("|").map((n) => (n.endsWith("ies") ? `${n.slice(0, -3)}y` : n.endsWith("ses") ? n.slice(0, -1) : n.replace(/s$/, ""))).join("|");
const OWNER = "(?:(?:the|my|our|these|those|your)\\s+)";
const ALL_ITEMS_QUESTION = new RegExp(
  [
    // "all (of) (the/my) offer letters": "all" with a plural document noun at most two words later.
    `\\ball\\s+(?:of\\s+)?${OWNER}*(?:[\\w-]+\\s+){0,2}?(?:${DOC_NOUNS})\\b`,
    // "every invoice", "each contract", "every one of my contracts"
    `\\b(?:every|each)\\s+(?:one\\s+of\\s+${OWNER}?)?(?:[\\w-]+\\s+)?(?:${DOC_NOUN_ONE}|${DOC_NOUNS})\\b`,
    // "list my invoices", "how many contracts", "which of my offers", "summarise the documents", "compare the leases"
    `\\b(?:list|how\\s+many|which\\s+of|summari[sz]e|compare)\\s+(?:all\\s+)?${OWNER}?(?:[\\w-]+\\s+){0,2}?(?:${DOC_NOUNS})\\b`,
    // asked for as a table, or side by side
    "\\b(?:tabular|tabulate|in\\s+a\\s+table|as\\s+a\\s+table|into\\s+a\\s+table|side\\s+by\\s+side)\\b",
    "\\b(?:make|give|create|show|build|prepare|draw)\\s+(?:me\\s+|us\\s+)?a\\s+table\\b",
  ].join("|"),
  "i",
);
export const asksAboutAllItems = (question: string) => ALL_ITEMS_QUESTION.test(question);

/**
 * Questions about the documents as a whole that share no words with them: a summary or
 * overview ("tell me short summary"), or a choice between them ("what is best for me?",
 * "which should I take?"). Keyword search finds nothing for these and the relevance gate would
 * call them off-topic, so they read the start of every document in scope instead.
 */
const BROAD_QUESTION = new RegExp(
  [
    "\\b(?:summary|summaries|summari[sz]e|summari[sz]ing|overview|tl;?dr|gist|recap|key\\s+points|main\\s+points|highlights)\\b",
    "\\bwhat(?:'s|\\s+is|\\s+are)\\s+(?:in\\s+)?(?:these|those|my|the|all)\\s+(?:documents|docs|files|letters|offers)(?:\\s+about)?\\b",
    "\\b(?:best|better|right|worst)\\s+(?:one\\s+)?(?:for|to)\\s+(?:me|us)\\b",
    "\\bwhich\\s+(?:one\\s+|offer\\s+|of\\s+(?:these|them|my\\s+\\w+)\\s+)?(?:should|would|do\\s+you\\s+(?:suggest|recommend)|is\\s+(?:the\\s+)?(?:best|better))\\b",
    "\\bshould\\s+i\\s+(?:take|choose|pick|accept|join|go\\s+with)\\b",
    "\\b(?:recommend|suggest)\\s+(?:one|which|the\\s+best)\\b",
    "\\bpros\\s+and\\s+cons\\b",
    "\\bcompare\\s+(?:them|these|those|all|everything)\\b",
  ].join("|"),
  "i",
);
export const asksBroadly = (question: string) => BROAD_QUESTION.test(question);

/**
 * The first passage of each current document in scope (by name, at most `total`), for a broad
 * question that search can't match. Scoped by user_id like every other read.
 */
export function openingPassages(db: DB, userId: string, documentIds: string[] | undefined, total: number): RetrievedChunk[] {
  const scoped = documentIds && documentIds.length > 0;
  const filter = scoped ? ` AND c.document_id IN (${documentIds.map(() => "?").join(",")})` : "";
  const rows = queryAll(
    db,
    retrievedChunkSchema,
    `SELECT c.id AS chunkId, c.document_id AS documentId, d.name AS documentName, c.version AS version,
            c.page_start AS pageStart, c.page_end AS pageEnd, c.text AS text
     FROM chunks c JOIN documents d ON d.id = c.document_id
     WHERE c.user_id = ? AND d.user_id = ? AND c.version = d.current_version${filter}
       AND c.ordinal = (SELECT MIN(c2.ordinal) FROM chunks c2 WHERE c2.document_id = c.document_id AND c2.user_id = ? AND c2.version = d.current_version)
     ORDER BY d.name
     LIMIT ?`,
    userId,
    userId,
    ...(scoped ? documentIds : []),
    userId,
    total,
  );
  return rows;
}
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

export type AnswerStatus = "answered" | "partial" | "not_found" | "unverified" | "no_model" | "no_documents" | "declined" | "error";

export interface RagResult {
  status: AnswerStatus;
  content: string;
  sources: StoredSource[];
  /** Tokens the model call used, when the model was called and reported them. No model call, no usage. */
  usage?: TokenUsage;
  /** Why the gate declined the question without a model call (status "declined"). */
  declined?: DeclineReason;
}

export interface RagDeps {
  db: DB;
  model?: AnswerModel;
  embedder?: Embedder;
  /** Relevance thresholds; defaults to DEFAULT_RELEVANCE. */
  relevance?: RelevanceSettings;
  /** Reorders the fused candidates (RERANK=on with a Voyage key). Optional. */
  reranker?: Reranker;
  /** Answer-quality switches; anything left out takes its default from loadRagOptions({}). */
  options?: Partial<RagOptions>;
}

const DEFAULT_OPTIONS = loadRagOptions({});
const optionsOf = (deps: RagDeps): RagOptions => ({ ...DEFAULT_OPTIONS, ...deps.options });

/** Resolves with `fallback` if `p` hasn't settled within `ms`. */
function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Reorders the top candidates with the reranker (a cross-encoder reads the query and each
 * passage together, which ranks better than either search alone). Candidates past the
 * reranked window keep their fused order after it. On an error or a timeout the fused
 * order is returned unchanged, so a reranker outage never stops answers.
 */
export async function rerankCandidates<T extends { text: string }>(deps: RagDeps, query: string, ranked: T[]): Promise<T[]> {
  if (!deps.reranker || ranked.length < 2) return ranked;
  const opts = optionsOf(deps);
  const head = ranked.slice(0, opts.rerankCandidates);
  const rest = ranked.slice(opts.rerankCandidates);
  try {
    const order = await within(
      deps.reranker.rerank(query, head.map((c) => c.text)),
      opts.rerankTimeoutMs,
      undefined,
    );
    if (!order) {
      logWarn("Rerank timed out; using the fused order", new Error(`no answer within ${opts.rerankTimeoutMs} ms`));
      return ranked;
    }
    const seen = new Set<number>();
    const reordered: T[] = [];
    for (const { index } of order) {
      if (index < 0 || index >= head.length || seen.has(index)) continue;
      seen.add(index);
      reordered.push(head[index]);
    }
    // Anything the reranker left out keeps its fused position after the reranked ones.
    head.forEach((c, i) => {
      if (!seen.has(i)) reordered.push(c);
    });
    return [...reordered, ...rest];
  } catch (err) {
    logWarn("Rerank failed; using the fused order", err);
    return ranked;
  }
}

export const DEFAULT_RELEVANCE: RelevanceSettings = { minTermCoverage: 0.5, minMatchedTerms: 3, minVectorScore: 0.5 };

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
  /** Passages past the per-document cap only fill free slots up to this many in all. */
  fillTo = total,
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
    if (picked.size >= Math.min(total, fillTo)) break;
    picked.add(c.chunkId);
    chosen.push(c);
  }
  const rank = new Map(ranked.map((c, i) => [c.chunkId, i]));
  chosen.sort((a, b) => rank.get(a.chunkId)! - rank.get(b.chunkId)!);
  return [...kept, ...chosen];
}

/** Hybrid search, scoped to the user (and to documentIds when given), then capped per document and in total. */
export async function retrieve(deps: RagDeps, userId: string, query: string, documentIds?: string[]): Promise<RetrievedChunk[]> {
  return (await retrieveScored(deps, userId, query, documentIds)).chunks;
}

/** retrieve(), plus the best semantic similarity among the selected passages (for the relevance check). */
async function retrieveScored(
  deps: RagDeps,
  userId: string,
  query: string,
  documentIds?: string[],
  limits: { total: number; perDocument: number; candidates: number; fillTo?: number } = { total: TOP_K, perDocument: MAX_PER_DOCUMENT, candidates: CANDIDATES },
): Promise<{ chunks: RetrievedChunk[]; vectorScores: Map<string, number>; matchedDocuments: Set<string> }> {
  const lists: Hit[][] = [keywordSearch(deps.db, userId, query, documentIds, limits.candidates)];
  const vectorScores = new Map<string, number>();
  if (deps.embedder) {
    try {
      const [q] = await deps.embedder.embed([query], "query");
      const hits = vectorSearch(deps.db, userId, q, documentIds, limits.candidates).filter((h) => h.score >= MIN_VECTOR_SCORE);
      for (const h of hits) vectorScores.set(h.chunkId, h.score);
      lists.push(hits);
    } catch (err) {
      logWarn("Query embedding failed; using keyword search only", err);
    }
  }
  const ranked = fuse(lists);
  if (ranked.length === 0) return { chunks: [], vectorScores, matchedDocuments: new Set() };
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
  const fused = ranked.map((h) => byId.get(h.chunkId)).filter((r): r is RetrievedChunk => !!r);
  return {
    chunks: selectPassages(await rerankCandidates(deps, query, fused), [], limits.total, limits.perDocument, limits.fillTo),
    vectorScores,
    // Every document with a matching passage, sent or not, so an answer can say how many it left out.
    matchedDocuments: new Set(fused.map((c) => c.documentId)),
  };
}

/**
 * Rough token count for `chars` characters of text. About 3 characters per token over-counts
 * English (nearer 4) so the budget also holds for scripts that take more tokens per character.
 */
export const estimateTokens = (chars: number) => Math.ceil(chars / 3);

/**
 * Every current passage of the documents in scope (all of the user's documents when no
 * scope is given), when together they fit in `maxTokens`; otherwise undefined and the
 * caller uses retrieval. Documents that retrieval ranked come first, in its order, so the
 * most relevant text sits at the start of the prompt; passages keep their order in each
 * document. Scoped by user_id like every other read.
 */
export function wholeDocumentChunks(
  db: DB,
  userId: string,
  documentIds: string[] | undefined,
  maxTokens: number,
  rankedDocumentIds: string[] = [],
): RetrievedChunk[] | undefined {
  const scoped = documentIds && documentIds.length > 0;
  const filter = scoped ? ` AND c.document_id IN (${documentIds.map(() => "?").join(",")})` : "";
  const params = scoped ? documentIds : [];
  const size = queryAll(
    db,
    z.object({ chars: z.number(), n: z.number() }),
    `SELECT COALESCE(SUM(length(c.text)), 0) AS chars, count(*) AS n
     FROM chunks c JOIN documents d ON d.id = c.document_id
     WHERE c.user_id = ? AND d.user_id = ? AND c.version = d.current_version${filter}`,
    userId,
    userId,
    ...params,
  )[0];
  if (!size || size.n === 0 || estimateTokens(size.chars) > maxTokens) return undefined;
  const rows = queryAll(
    db,
    retrievedChunkSchema,
    `SELECT c.id AS chunkId, c.document_id AS documentId, d.name AS documentName, c.version AS version,
            c.page_start AS pageStart, c.page_end AS pageEnd, c.text AS text
     FROM chunks c JOIN documents d ON d.id = c.document_id
     WHERE c.user_id = ? AND d.user_id = ? AND c.version = d.current_version${filter}
     ORDER BY d.name, c.ordinal`,
    userId,
    userId,
    ...params,
  );
  const rank = new Map<string, number>();
  for (const id of rankedDocumentIds) if (!rank.has(id)) rank.set(id, rank.size);
  const position = (id: string) => rank.get(id) ?? Number.MAX_SAFE_INTEGER;
  // Array.prototype.sort is stable, so passages keep their document order within each document.
  return rows.sort((a, b) => position(a.documentId) - position(b.documentId));
}

/**
 * When the whole scope doesn't fit (one long report among short letters), read whole the
 * documents retrieval matched, in its order, as long as they fit in `maxTokens`, and keep
 * just the retrieved passages of a document too long to send whole. Without this, one big
 * file turns whole-document mode off for every short file next to it, and a table of every
 * letter gets one passage per letter, often not the one with the figures.
 * Returns undefined when no document can be sent whole. Scoped by user_id.
 */
export function wholeWhereTheyFit(db: DB, userId: string, retrieved: RetrievedChunk[], maxTokens: number): RetrievedChunk[] | undefined {
  const order: string[] = [];
  for (const c of retrieved) if (!order.includes(c.documentId)) order.push(c.documentId);
  if (order.length === 0) return undefined;
  const sizes = new Map(
    queryAll(
      db,
      z.object({ documentId: z.string(), chars: z.number() }),
      `SELECT c.document_id AS documentId, COALESCE(SUM(length(c.text)), 0) AS chars
       FROM chunks c JOIN documents d ON d.id = c.document_id
       WHERE c.user_id = ? AND d.user_id = ? AND c.version = d.current_version AND c.document_id IN (${order.map(() => "?").join(",")})
       GROUP BY c.document_id`,
      userId,
      userId,
      ...order,
    ).map((r) => [r.documentId, r.chars]),
  );
  // Retrieved passages of every document are always kept, so budget them first.
  let left = maxTokens - estimateTokens(retrieved.reduce((n, c) => n + c.text.length, 0));
  const whole = new Set<string>();
  for (const id of order) {
    const own = retrieved.filter((c) => c.documentId === id).reduce((n, c) => n + c.text.length, 0);
    const extra = estimateTokens((sizes.get(id) ?? 0) - own);
    if (extra <= left) {
      whole.add(id);
      left -= extra;
    }
  }
  if (whole.size === 0) return undefined;
  const rows = queryAll(
    db,
    retrievedChunkSchema,
    `SELECT c.id AS chunkId, c.document_id AS documentId, d.name AS documentName, c.version AS version,
            c.page_start AS pageStart, c.page_end AS pageEnd, c.text AS text
     FROM chunks c JOIN documents d ON d.id = c.document_id
     WHERE c.user_id = ? AND d.user_id = ? AND c.version = d.current_version AND c.document_id IN (${[...whole].map(() => "?").join(",")})
     ORDER BY c.ordinal`,
    userId,
    userId,
    ...whole,
  );
  const out: RetrievedChunk[] = [];
  for (const id of order) out.push(...(whole.has(id) ? rows.filter((r) => r.documentId === id) : retrieved.filter((c) => c.documentId === id)));
  return out;
}

/**
 * Whether the passages found are about the question at all. Search returns its
 * best matches even when they share one common word with the question, so
 * "who won the 2022 world cup?" can retrieve a contract that mentions "world".
 * The question counts as found when, across the selected passages:
 * - at least RELEVANCE_MIN_TERM_COVERAGE of its search terms appear (half, by default), or
 * - at least RELEVANCE_MIN_MATCHED_TERMS of them do (3), for long questions, or
 * - a passage is semantically close (cosine >= RELEVANCE_MIN_VECTOR_SCORE, 0.5), when embeddings are on.
 * Below all three, the answer is "not in your documents" and the model isn't called.
 */
export function isRelevant(
  db: DB,
  userId: string,
  question: string,
  chunks: RetrievedChunk[],
  vectorScores: Map<string, number>,
  settings: RelevanceSettings = DEFAULT_RELEVANCE,
): boolean {
  if (chunks.some((c) => (vectorScores.get(c.chunkId) ?? 0) >= settings.minVectorScore)) return true;
  const { terms, matched } = termCoverage(db, userId, question, chunks.map((c) => c.chunkId));
  if (terms === 0 || matched === 0) return false;
  return matched / terms >= settings.minTermCoverage || matched >= settings.minMatchedTerms;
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

/**
 * The passage shown with a cited source: the start of the passage, unless the quoted words
 * sit past it. Then the window starts at the line a little before the first quote, so the
 * person sees the words the answer quoted, highlighted, without scrolling a 260-row table.
 */
export function excerptFor(text: string, quotes: string[], max = 700): string {
  if (text.length <= max) return text;
  const lower = text.toLowerCase();
  const at = quotes.map((q) => lower.indexOf(q.toLowerCase())).filter((i) => i >= 0);
  if (at.length === 0) return excerpt(text, max);
  const first = Math.min(...at);
  const lastEnd = Math.max(...quotes.map((q) => {
    const i = lower.indexOf(q.toLowerCase());
    return i >= 0 ? i + q.length : 0;
  }));
  if (lastEnd <= max) return excerpt(text, max);
  // Start a few lines before the quote, at a line break when there is one.
  const back = Math.max(0, first - 200);
  const nl = text.indexOf("\n", back);
  const start = nl >= 0 && nl < first ? nl + 1 : back;
  const end = Math.min(text.length, start + max - 1);
  return `…${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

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

const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"' };
/** Undoes escapeXml/escapeAttr in one pass, so "&amp;lt;" becomes "&lt;", not "<". */
const unescapeXml = (s: string) => s.replace(/&(amp|lt|gt|quot);/g, (_m, e: string) => XML_ENTITIES[e]);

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
    const raw = String(c.quote ?? "").trim();
    if (!chunk) continue;
    const text = normalizeForMatch(chunk.text);
    const found = (q: string) => normalizeForMatch(q).length >= 3 && text.includes(normalizeForMatch(q));
    // The model reads passages escaped (buildAnswerPrompt), so it may copy "&amp;" where the
    // document says "&". Either form must still be in the passage; the stored quote is the one that was.
    const quote = found(raw) ? raw : found(unescapeXml(raw)) ? unescapeXml(raw) : undefined;
    if (!quote) continue;
    const list = quotesByLabel.get(label) ?? [];
    if (!list.includes(quote)) list.push(quote);
    quotesByLabel.set(label, list);
  }

  const order: string[] = [];
  // Only the [S#] labels the prompt asked for become source numbers. A bare "[2]" the model
  // wrote itself would look like a verified citation, so it is removed first.
  const content = modelAnswer.answer
    .replace(/\s*\[\s*\d+\s*\]/g, "")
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
      excerpt: excerptFor(c.text, quotesByLabel.get(label)!),
    };
  });
  return { content, sources, verified: sources.length > 0 };
}

export const MESSAGES = {
  noDocuments: "You haven't uploaded any documents yet. Upload a PDF, Word, Excel, PowerPoint, HTML, text, Markdown or CSV file and ask again.",
  notFound:
    "Your documents don't cover this, so I won't guess. Ask about something your files state, like a figure, a date or a clause, or upload the file that has the answer.",
  unverified:
    "I couldn't verify an answer to this against your documents, so I'm not showing one. The closest passages are below if you want to check them yourself.",
  noModel:
    "No AI model is configured on this server, so I can't write an answer. These are the passages from your documents that best match your question:",
  refused: "I can't answer this one. The closest passages from your documents are below.",
  timeout:
    "Writing an answer took too long, so I stopped. Please try again in a moment, or ask about fewer documents. The closest passages are below.",
};

/** Adds two token counts; undefined when neither call reported one. */
export function addUsage(a?: TokenUsage, b?: TokenUsage): TokenUsage | undefined {
  if (!a) return b;
  if (!b) return a;
  return { inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens };
}

export async function answerQuestion(
  deps: RagDeps,
  userId: string,
  question: string,
  history: Turn[],
  documentIds?: string[],
): Promise<RagResult> {
  const hasDocs = deps.db.prepare("SELECT 1 FROM documents WHERE user_id = ? LIMIT 1").get(userId) !== undefined;
  if (!hasDocs) return { status: "no_documents", content: MESSAGES.noDocuments, sources: [] };

  // Gate 1, before any search or model call: requests that plainly aren't questions
  // about documents. If the words that tripped a rule (three or more) are in the
  // user's own documents, that rule is about them and doesn't count. Every rule
  // the question trips must be cleared this way, or it is declined.
  const blocked = screenAll(question).find(
    (m) => !(overridableByDocuments(m) && phraseInDocuments(deps.db, userId, m.phrase, documentIds)),
  );
  if (blocked) return { status: "declined", content: DECLINE_MESSAGES[blocked.reason], sources: [], declined: blocked.reason };

  // Follow-ups ("and for Starter?") are searched as a standalone question built from the
  // previous turn: by rule (FOLLOWUP_REWRITE=rules, the default) or by a small model call
  // (=model). The rewrite is used for search only; the model gets the user's own words.
  const opts = optionsOf(deps);
  const followUp = detectFollowUp(question, history);
  let rewritten: string | undefined;
  let modelRewrote = false;
  let rewriteUsage: TokenUsage | undefined;
  if (opts.followUpRewrite !== "off" && followUp.isFollowUp) {
    rewritten = ruleRewrite(question, followUp.previous!);
    if (opts.followUpRewrite === "model" && deps.model?.rewriteQuestion) {
      try {
        const r = await deps.model.rewriteQuestion({ question, history: history.slice(-4) });
        rewriteUsage = r.usage;
        if (r.question.trim()) {
          rewritten = r.question.trim();
          modelRewrote = true;
        }
      } catch (err) {
        logWarn("Follow-up rewrite failed; using the rule-based rewrite", err);
        rewriteUsage = (err as { usage?: TokenUsage }).usage;
      }
    }
  }
  const result = await answerFromDocuments(deps, opts, userId, question, history, documentIds, { followUp, rewritten, modelRewrote });
  return { ...result, usage: addUsage(rewriteUsage, result.usage) };
}

async function answerFromDocuments(
  deps: RagDeps,
  opts: RagOptions,
  userId: string,
  question: string,
  history: Turn[],
  documentIds: string[] | undefined,
  standalone: { followUp: FollowUp; rewritten?: string; modelRewrote: boolean },
): Promise<RagResult> {
  const { followUp, rewritten, modelRewrote } = standalone;
  const ownTerms = termCoverage(deps.db, userId, question, []).terms;
  // An explicit follow-up, or one with almost no words of its own, ranks the standalone
  // question's passages first. Otherwise the question's own passages rank first and the
  // standalone ones only fill free slots, so a short standalone question isn't pulled
  // toward the previous topic.
  const rewrittenFirst = modelRewrote || followUp.cue || ownTerms < 2;
  // A follow-up with a subject of its own ("What is Acme's probation period?") is about
  // that subject, even after a question about every document; a bare or connected
  // follow-up ("and their joining dates?", "add notice period") carries "all documents" over.
  const allItems = asksAboutAllItems(question) || (!!rewritten && (ownTerms < 2 || followUp.cue) && asksAboutAllItems(rewritten));
  // A summary or a choice between the documents is about all of them, whatever its words.
  const broad = asksBroadly(question);
  const limits = allItems || broad ? ALL_ITEMS : undefined;
  const first = await retrieveScored(deps, userId, question, documentIds, limits);
  let chunks = first.chunks;
  const vectorScores = first.vectorScores;
  const matchedDocuments = first.matchedDocuments;
  if (rewritten) {
    const extra = await retrieveScored(deps, userId, rewritten, documentIds, limits);
    for (const [id, score] of extra.vectorScores) if (!vectorScores.has(id)) vectorScores.set(id, score);
    for (const id of extra.matchedDocuments) matchedDocuments.add(id);
    const total = limits?.total ?? TOP_K;
    const perDocument = limits?.perDocument ?? MAX_PER_DOCUMENT;
    chunks = rewrittenFirst
      ? selectPassages(chunks, extra.chunks, total, perDocument, limits?.fillTo)
      : selectPassages(extra.chunks, chunks, total, perDocument, limits?.fillTo);
  }
  if (broad) {
    // Whatever search found comes first; then the opening passage of every other document.
    const seen = new Set(chunks.map((c) => c.documentId));
    chunks = [...chunks, ...openingPassages(deps.db, userId, documentIds, ALL_ITEMS.total).filter((c) => !seen.has(c.documentId))].slice(0, ALL_ITEMS.total);
  }
  if (chunks.length === 0) return { status: "not_found", content: MESSAGES.notFound, sources: [] };

  // Whole-document mode: when everything in scope fits the budget, the model reads all of
  // it instead of the top matches, so retrieval can't miss the passage that answers. Each
  // passage still goes in its own labelled <source>, so quotes are checked the same way.
  const whole = opts.wholeDocument
    ? wholeDocumentChunks(deps.db, userId, documentIds, opts.wholeDocumentMaxTokens, chunks.map((c) => c.documentId))
    : undefined;
  // The scope didn't fit whole: still read whole each matched document that fits.
  const partlyWhole = opts.wholeDocument && !whole ? wholeWhereTheyFit(deps.db, userId, chunks, opts.wholeDocumentMaxTokens) : undefined;
  const sent = whole ?? partlyWhole ?? chunks;

  // Gate 2: search always returns its best matches, so check they are about the
  // question before paying for a model call. A follow-up made only of words like
  // "and why?", or one that points back ("is it renewable?"), is judged by its standalone form.
  const relevance = deps.relevance ?? DEFAULT_RELEVANCE;
  // A broad question is about the documents by definition, so it skips this check (the
  // off-topic screen above still applies, and every quote is still checked below).
  const relevant =
    broad ||
    isRelevant(deps.db, userId, question, sent, vectorScores, relevance) ||
    (!!rewritten &&
      (ownTerms === 0 || followUp.cue || modelRewrote) &&
      isRelevant(deps.db, userId, rewritten, sent, vectorScores, relevance));
  if (!relevant) return { status: "not_found", content: MESSAGES.notFound, sources: [] };

  if (!deps.model) return { status: "no_model", content: MESSAGES.noModel, sources: related(chunks, 3) };

  const labelled = new Map<string, RetrievedChunk>();
  const sources: SourceForModel[] = sent.map((c, i) => {
    const label = `S${i + 1}`;
    labelled.set(label, c);
    const source: SourceForModel = { label, documentName: c.documentName, version: c.version, pages: pagesLabel(c), text: c.text };
    // Passages that read like instructions to an AI are marked in the prompt as well as warned about on upload.
    if (findInstructionLikeText(c.text)) source.flagged = true;
    return source;
  });

  const coverage = { inScope: documentsInScope(deps.db, userId, documentIds), inSources: new Set(sent.map((c) => c.documentId)).size };

  let modelAnswer: ModelAnswer;
  let usage: TokenUsage | undefined;
  try {
    const reply = await deps.model.answer({ question, history, sources, coverage });
    usage = reply.usage;
    modelAnswer = parseModelAnswer(reply);
  } catch (err) {
    // A refused or cut-off call still used tokens, and those are charged.
    const spent = err instanceof ModelRefusedError || err instanceof ModelOutputError ? err.usage : undefined;
    if (err instanceof ModelRefusedError) {
      return { status: "unverified", content: MESSAGES.refused, sources: related(chunks, 3), usage: spent };
    }
    if (err instanceof ModelTimeoutError) {
      logWarn("Answer timed out", err);
      return { status: "unverified", content: MESSAGES.timeout, sources: related(chunks, 3) };
    }
    if (err instanceof ModelOutputError) {
      logWarn("Answer was unusable", err);
      return { status: "unverified", content: MESSAGES.unverified, sources: related(chunks, 3), usage: spent ?? usage };
    }
    throw err;
  }

  if (modelAnswer.status === "not_found") return { status: "not_found", content: MESSAGES.notFound, sources: [], usage };

  // The output check: an answer is shown only if at least one of its quotes is
  // found, word for word, in the passage it cites.
  const verified = verifyAnswer(modelAnswer, labelled);
  if (!verified.verified || !verified.content) {
    return { status: "unverified", content: MESSAGES.unverified, sources: related(chunks, 3), usage };
  }
  let content = verified.content;

  // Sentence check: a real quote doesn't prove the sentences around it. Every sentence
  // shown must carry a verified citation; the rest are dropped. Nothing cited left, no answer.
  // After the optional support check removes sentences, labels are checked again, so no
  // heading or column name is left standing over rows that were removed.
  let recheck = (text: string) => text;
  if (opts.sentenceCheck) {
    // Headings, column names and lead-ins may only use words from the question or the
    // passages cited under them, so each cited source's full passage goes with its number.
    const passages = new Map<number, string>();
    for (const src of verified.sources) {
      const chunk = [...labelled.values()].find((c) => c.documentId === src.documentId && c.version === src.version && c.text.includes(src.excerpt.replace(/^…|…$/g, "")));
      passages.set(src.n, `${src.documentName} | ${chunk?.text ?? src.excerpt}`);
    }
    const ground = { question: rewritten ? `${question} | ${rewritten}` : question, sources: passages };
    const checked = keepCitedSentences(content, ground);
    // The model did cite verified quotes, but nothing it wrote around them could be shown:
    // that is an unverified answer (closest passages only), not a "not found".
    if (!checked.content) return { status: "unverified", content: MESSAGES.unverified, sources: related(chunks, 3), usage };
    content = checked.content;
    recheck = (text) => keepCitedSentences(text, ground).content;
  }

  // Optional (SUPPORT_CHECK=model): a small model checks that each sentence's own quotes
  // state what it says, and unsupported sentences are dropped too. If the check fails,
  // the quote-checked answer stands.
  if (opts.supportCheck && deps.model.checkSupport) {
    const claims = citedSentences(content).map((c) => ({
      sentence: c.sentence,
      quotes: c.markers.flatMap((n) => verified.sources[n - 1]?.quotes ?? []),
    }));
    try {
      const judged = await deps.model.checkSupport(claims);
      usage = addUsage(usage, judged.usage);
      const unsupported = new Set(claims.filter((_, i) => judged.supported[i] === false).map((c) => c.sentence));
      if (unsupported.size > 0) {
        content = recheck(removeSentences(content, unsupported));
        if (!/\[\d+\]/.test(content)) return { status: "not_found", content: MESSAGES.notFound, sources: [], usage };
      }
    } catch (err) {
      logWarn("Support check failed; keeping the quote-checked answer", err);
      usage = addUsage(usage, (err as { usage?: TokenUsage }).usage);
    }
  }
  // Working the answer shows ("44,00,000 + 4,40,000 = 48,40,000") must add up: a sentence or
  // table row whose sum is wrong is dropped, like a sentence without a verified quote.
  const wrong = wrongWorking(content);
  if (wrong.length > 0) {
    content = recheck(dropLinesWith(content, wrong));
    if (!/\[\d+\]/.test(content)) return { status: "unverified", content: MESSAGES.unverified, sources: related(chunks, 3), usage };
  }

  // Every amount shown must come from the documents (or an earlier answer, itself checked)
  // or from working on them shown above. A converted, estimated or outside figure, such as
  // an exchange rate or a living cost, is dropped with its sentence or row, like a sum that
  // doesn't add up. Conversions between currencies are dropped whatever rate they use.
  const ground = [...history.filter((t) => t.role === "assistant").map((t) => t.content), ...sources.map((s) => s.text)].join("\n");
  const unsourced = ungroundedFigures(content, ground);
  if (unsourced.length > 0) {
    content = recheck(dropLinesWith(content, unsourced));
    if (!/\[\d+\]/.test(content)) return { status: "unverified", content: MESSAGES.unverified, sources: related(chunks, 3), usage };
  }

  // A question about every item that hit the passage cap says so plainly. Only when the 60-document cap was reached and more documents matched. Below the cap,
  // every matching document already got a passage; a document that only shares a common
  // word with the question isn't one the answer "left out".
  if (allItems && !whole && coverage.inSources >= ALL_ITEMS.total && coverage.inSources < matchedDocuments.size) {
    content += `\n\nThis answer is based on ${coverage.inSources} of the ${matchedDocuments.size} matching documents. To cover the rest, ask about one folder or fewer files at a time.`;
  }
  return { status: modelAnswer.status, content, sources: verified.sources, usage };
}

/** Removes every sentence (or whole table row) that contains one of `fragments`. */
function dropLinesWith(content: string, fragments: string[]): string {
  const plain = (t: string) => t.replace(/\*\*|__/g, "");
  const hit = (t: string) => fragments.some((f) => plain(t).includes(f));
  const bad = new Set<string>();
  for (const line of content.split("\n")) {
    if (!hit(line)) continue;
    if (line.includes("|")) bad.add(line.trim());
    else for (const s of splitAnswerSentences(line)) if (hit(s)) bad.add(s);
  }
  const rows = content
    .split("\n")
    .filter((l) => !(l.includes("|") && bad.has(l.trim())))
    .join("\n");
  return removeSentences(rows, bad);
}

const splitAnswerSentences = (line: string) => line.trim().split(/(?<=[.!?](?:\s*\[\d+\])*)\s+(?=[\p{Lu}\p{N}])/u);

/** How many of the user's documents a question is about: the scoped ones, or all of them. */
function documentsInScope(db: DB, userId: string, documentIds?: string[]): number {
  if (documentIds && documentIds.length > 0) {
    const row = db
      .prepare(`SELECT count(*) AS n FROM documents WHERE user_id = ? AND id IN (${documentIds.map(() => "?").join(",")})`)
      .get(userId, ...documentIds) as { n: number };
    return row.n;
  }
  return (db.prepare("SELECT count(*) AS n FROM documents WHERE user_id = ?").get(userId) as { n: number }).n;
}
